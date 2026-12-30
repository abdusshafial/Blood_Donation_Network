use std::{env, net::SocketAddr, sync::Arc};

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgPoolOptions, FromRow, PgPool};
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use uuid::Uuid;

const SESSION_SECONDS: i64 = 7 * 24 * 60 * 60;
const BLOOD_GROUPS: [&str; 8] = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

#[derive(Clone)]
struct AppState {
    pool: PgPool,
    frontend_origin: String,
    secure_cookie: bool,
}

#[derive(Debug)]
enum ApiError {
    BadRequest(&'static str),
    Unauthorized,
    Forbidden,
    Conflict,
    Internal(sqlx::Error),
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        Self::Internal(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::BadRequest(message) => (StatusCode::BAD_REQUEST, message),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "Please sign in to continue."),
            Self::Forbidden => (StatusCode::FORBIDDEN, "Request origin is not allowed."),
            Self::Conflict => (
                StatusCode::CONFLICT,
                "An account with this email already exists.",
            ),
            Self::Internal(error) => {
                tracing::error!(error = %error, "request failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "The request could not be completed.",
                )
            }
        };
        (status, Json(serde_json::json!({ "error": message }))).into_response()
    }
}

#[derive(Deserialize)]
struct AuthInput {
    email: String,
    password: String,
}

#[derive(Deserialize)]
struct DonorInput {
    name: String,
    blood_group: String,
    city: String,
}

#[derive(Deserialize)]
struct DonorSearch {
    blood_group: Option<String>,
    city: Option<String>,
}

#[derive(Deserialize)]
struct BloodRequestInput {
    blood_group: String,
    city: String,
    units: i16,
    notes: Option<String>,
}

#[derive(Serialize, FromRow)]
struct UserView {
    id: Uuid,
    email: String,
}

#[derive(Serialize, FromRow)]
struct DonorView {
    id: Uuid,
    name: String,
    blood_group: String,
    city: String,
}

#[derive(Serialize, FromRow)]
struct RequestView {
    id: Uuid,
    blood_group: String,
    city: String,
    units: i16,
    notes: Option<String>,
    status: String,
    created_at: chrono::DateTime<chrono::Utc>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            env::var("RUST_LOG").unwrap_or_else(|_| "lifedrop_api=info,tower_http=info".into()),
        )
        .init();

    let database_url = env::var("DATABASE_URL")?;
    let frontend_origin =
        env::var("FRONTEND_ORIGIN").unwrap_or_else(|_| "http://localhost:5173".into());
    let app_env = env::var("APP_ENV").unwrap_or_else(|_| "production".into());
    let secure_cookie = match app_env.as_str() {
        "development" => false,
        "production" => true,
        _ => return Err("APP_ENV must be either development or production".into()),
    };
    if secure_cookie && !frontend_origin.starts_with("https://") {
        return Err("FRONTEND_ORIGIN must use HTTPS in production".into());
    }
    let port: u16 = env::var("PORT").unwrap_or_else(|_| "3000".into()).parse()?;

    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&database_url)
        .await?;
    sqlx::migrate!("./migrations").run(&pool).await?;

    let state = Arc::new(AppState {
        pool,
        frontend_origin: frontend_origin.clone(),
        secure_cookie,
    });
    let allowed_origin: HeaderValue = frontend_origin.parse()?;
    let cors = CorsLayer::new()
        .allow_origin(allowed_origin)
        .allow_credentials(true)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE]);
    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/me", get(current_user))
        .route("/api/auth/logout", post(logout))
        .route("/api/donors", get(search_donors))
        .route("/api/donors/me", put(save_donor))
        .route("/api/requests", post(create_request))
        .route("/api/requests/mine", get(my_requests))
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!(%address, "LifeDrop API listening");
    axum::serve(listener, app).await?;
    Ok(())
}

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "status": "ok" }))
}

async fn register(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<AuthInput>,
) -> Result<Response, ApiError> {
    verify_origin(&headers, &state)?;
    let email = normalize_email(input.email)?;
    validate_password(&input.password)?;
    let password_hash = hash_password(input.password).await?;
    let user_id = Uuid::new_v4();

    let insert = sqlx::query("INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)")
        .bind(user_id)
        .bind(&email)
        .bind(password_hash)
        .execute(&state.pool)
        .await;
    if let Err(error) = insert {
        if error
            .as_database_error()
            .and_then(|database_error| database_error.code())
            .as_deref()
            == Some("23505")
        {
            return Err(ApiError::Conflict);
        }
        return Err(ApiError::Internal(error));
    }

    let user = UserView { id: user_id, email };
    let cookie = create_session(&state, user_id).await?;
    Ok(auth_response(
        cookie,
        state.secure_cookie,
        Json(serde_json::json!({ "user": user })),
    ))
}

async fn login(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<AuthInput>,
) -> Result<Response, ApiError> {
    verify_origin(&headers, &state)?;
    let email = normalize_email(input.email)?;
    if input.password.len() > 128 {
        return Err(ApiError::Unauthorized);
    }
    let account = sqlx::query_as::<_, (Uuid, String, String)>(
        "SELECT id, email, password_hash FROM users WHERE email = $1",
    )
    .bind(email)
    .fetch_optional(&state.pool)
    .await?
    .ok_or(ApiError::Unauthorized)?;

    verify_password(input.password, account.2.clone()).await?;
    let user = UserView {
        id: account.0,
        email: account.1,
    };
    let cookie = create_session(&state, user.id).await?;
    Ok(auth_response(
        cookie,
        state.secure_cookie,
        Json(serde_json::json!({ "user": user })),
    ))
}

async fn current_user(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let Some(token) = session_token(&headers) else {
        return Ok(Json(serde_json::json!({ "user": null })));
    };
    let token_hash = hash_token(&token);
    let user = sqlx::query_as::<_, UserView>(
        "SELECT users.id, users.email
         FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = $1 AND sessions.expires_at > NOW()",
    )
    .bind(token_hash)
    .fetch_optional(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "user": user })))
}

async fn logout(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    verify_origin(&headers, &state)?;
    if let Some(token) = session_token(&headers) {
        sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
            .bind(hash_token(&token))
            .execute(&state.pool)
            .await?;
    }
    let mut response = Json(serde_json::json!({ "ok": true })).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        cookie_header("", state.secure_cookie, true)?,
    );
    Ok(response)
}

async fn search_donors(
    State(state): State<Arc<AppState>>,
    Query(search): Query<DonorSearch>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let blood_group = search
        .blood_group
        .map(|group| normalize_blood_group(&group))
        .transpose()?;
    let city = search
        .city
        .map(|value| bounded_text(value, 100, "City"))
        .transpose()?;
    let donors = sqlx::query_as::<_, DonorView>(
        "SELECT users.id, donor_profiles.name, donor_profiles.blood_group, donor_profiles.city
         FROM donor_profiles JOIN users ON users.id = donor_profiles.user_id
         WHERE donor_profiles.available = TRUE
           AND ($1::text IS NULL OR donor_profiles.blood_group = $1)
           AND ($2::text IS NULL OR lower(donor_profiles.city) = lower($2))
         ORDER BY donor_profiles.updated_at DESC
         LIMIT 50",
    )
    .bind(blood_group)
    .bind(city)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "donors": donors })))
}

async fn save_donor(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<DonorInput>,
) -> Result<Json<serde_json::Value>, ApiError> {
    verify_origin(&headers, &state)?;
    let user_id = authenticated_user(&headers, &state).await?;
    let name = bounded_text(input.name, 100, "Name")?;
    let city = bounded_text(input.city, 100, "City")?;
    let blood_group = normalize_blood_group(&input.blood_group)?;
    sqlx::query(
        "INSERT INTO donor_profiles (user_id, name, blood_group, city)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET
           name = EXCLUDED.name, blood_group = EXCLUDED.blood_group,
           city = EXCLUDED.city, available = TRUE, updated_at = NOW()",
    )
    .bind(user_id)
    .bind(name)
    .bind(blood_group)
    .bind(city)
    .execute(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn create_request(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<BloodRequestInput>,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    verify_origin(&headers, &state)?;
    let user_id = authenticated_user(&headers, &state).await?;
    if !(1..=20).contains(&input.units) {
        return Err(ApiError::BadRequest("Units must be between 1 and 20."));
    }
    let blood_group = normalize_blood_group(&input.blood_group)?;
    let city = bounded_text(input.city, 100, "City")?;
    let notes = input
        .notes
        .map(|value| bounded_text(value, 1000, "Notes"))
        .transpose()?
        .filter(|value| !value.is_empty());
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO blood_requests (id, user_id, blood_group, city, units, notes)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(id)
    .bind(user_id)
    .bind(blood_group)
    .bind(city)
    .bind(input.units)
    .bind(notes)
    .execute(&state.pool)
    .await?;
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

async fn my_requests(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let user_id = authenticated_user(&headers, &state).await?;
    let requests = sqlx::query_as::<_, RequestView>(
        "SELECT id, blood_group, city, units, notes, status, created_at
         FROM blood_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50",
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "requests": requests })))
}

fn verify_origin(headers: &HeaderMap, state: &AppState) -> Result<(), ApiError> {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    if origin == Some(state.frontend_origin.as_str()) {
        Ok(())
    } else {
        Err(ApiError::Forbidden)
    }
}

async fn authenticated_user(headers: &HeaderMap, state: &AppState) -> Result<Uuid, ApiError> {
    let token = session_token(headers).ok_or(ApiError::Unauthorized)?;
    let user_id = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > NOW()",
    )
    .bind(hash_token(&token))
    .fetch_optional(&state.pool)
    .await?
    .ok_or(ApiError::Unauthorized)?;
    Ok(user_id)
}

async fn create_session(state: &AppState, user_id: Uuid) -> Result<String, ApiError> {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    sqlx::query("DELETE FROM sessions WHERE expires_at <= NOW()")
        .execute(&state.pool)
        .await?;
    sqlx::query(
        "INSERT INTO sessions (token_hash, user_id, expires_at)
         VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 second'))",
    )
    .bind(hash_token(&token))
    .bind(user_id)
    .bind(SESSION_SECONDS)
    .execute(&state.pool)
    .await?;
    Ok(token)
}

fn auth_response<T: Serialize>(token: String, secure_cookie: bool, body: Json<T>) -> Response {
    let mut response = body.into_response();
    match cookie_header(&token, secure_cookie, false) {
        Ok(cookie) => {
            response.headers_mut().insert(header::SET_COOKIE, cookie);
            response
        }
        Err(error) => {
            tracing::error!(error = %error, "could not create session cookie");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({
                    "error": "The request could not be completed."
                })),
            )
                .into_response()
        }
    }
}

fn cookie_header(token: &str, secure: bool, clear: bool) -> Result<HeaderValue, ApiError> {
    let mut cookie = if clear {
        "session=; HttpOnly; SameSite=Lax; Path=/api; Max-Age=0".to_owned()
    } else {
        format!("session={token}; HttpOnly; SameSite=Lax; Path=/api; Max-Age={SESSION_SECONDS}")
    };
    if secure {
        cookie.push_str("; Secure");
    }
    HeaderValue::from_str(&cookie).map_err(|_| ApiError::BadRequest("Invalid session cookie."))
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    cookie.split(';').find_map(|part| {
        let (name, value) = part.trim().split_once('=')?;
        if name == "session"
            && value.len() == 64
            && value.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            Some(value.to_owned())
        } else {
            None
        }
    })
}

fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

fn normalize_email(value: String) -> Result<String, ApiError> {
    let email = value.trim().to_ascii_lowercase();
    let Some((local, domain)) = email.split_once('@') else {
        return Err(ApiError::BadRequest("Enter a valid email address."));
    };
    if email.len() > 254
        || local.is_empty()
        || domain.is_empty()
        || domain.contains('@')
        || email.chars().any(char::is_whitespace)
    {
        return Err(ApiError::BadRequest("Enter a valid email address."));
    }
    Ok(email)
}

fn normalize_blood_group(value: &str) -> Result<String, ApiError> {
    let group = value.trim().replace('−', "-");
    if BLOOD_GROUPS.contains(&group.as_str()) {
        Ok(group)
    } else {
        Err(ApiError::BadRequest("Select a valid blood group."))
    }
}

fn bounded_text(value: String, max: usize, label: &'static str) -> Result<String, ApiError> {
    let text = value.trim().to_owned();
    if text.is_empty() || text.chars().count() > max {
        return Err(ApiError::BadRequest(label));
    }
    Ok(text)
}

fn validate_password(password: &str) -> Result<(), ApiError> {
    if password.chars().count() < 10 || password.len() > 128 {
        return Err(ApiError::BadRequest(
            "Password must be at least 10 characters and no more than 128 bytes.",
        ));
    }
    Ok(())
}

async fn hash_password(password: String) -> Result<String, ApiError> {
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut OsRng);
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|hash| hash.to_string())
            .map_err(|_| ApiError::BadRequest("Could not secure the password."))
    })
    .await
    .map_err(|_| ApiError::BadRequest("Could not secure the password."))?
}

async fn verify_password(password: String, stored_hash: String) -> Result<(), ApiError> {
    tokio::task::spawn_blocking(move || {
        let parsed = PasswordHash::new(&stored_hash).map_err(|_| ApiError::Unauthorized)?;
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .map_err(|_| ApiError::Unauthorized)
    })
    .await
    .map_err(|_| ApiError::Unauthorized)?
}
