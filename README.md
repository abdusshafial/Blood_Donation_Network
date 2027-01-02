# LifeDrop

A blood-donation community app with a React + TypeScript frontend, a Rust API, and PostgreSQL.

## What is included

- Search public donor profiles by blood group and city.
- Sign up and sign in with Argon2id password hashing and server-managed sessions.
- Create or update a donor profile.
- Submit and privately track blood requests.
- Responsive interface; public donor results never include email addresses or phone numbers.

## Requirements

- Node.js 20.19+ and npm
- Rust stable toolchain (`rustup` / `cargo`)
- PostgreSQL 14+
- On Windows, Visual Studio C++ Build Tools (the Rust MSVC linker)

## Run locally

1. Create a PostgreSQL database named `lifedrop`.
2. Copy `server/.env.example` to `server/.env` and set `DATABASE_URL` to your local database. Keep `.env` files private.
3. In a terminal, start the API:

   ```powershell
   cd server
   cargo run
   ```

   The API runs on `http://127.0.0.1:3000` and applies its SQL migrations at startup.
4. In a second terminal at the project root:

   ```powershell
   npm install
   npm run dev
   ```

   Open the Vite URL (normally `http://localhost:5173`). Vite proxies `/api` requests to the local Rust service.

## Security configuration

- Set `FRONTEND_ORIGIN` to the exact browser origin that is allowed to call the API.
- For deployment, set `APP_ENV=production`, use HTTPS, and set `FRONTEND_ORIGIN` to the HTTPS frontend origin. Production cookies are marked `Secure`.
- Use a unique, high-entropy database password and a managed secrets store for production configuration.
- Deploy behind an HTTPS reverse proxy, add rate limiting and operational monitoring, and review privacy, moderation, and local blood-donation regulations before accepting real users.

The API uses HttpOnly, SameSite=Lax session cookies; stores only a SHA-256 digest of random session tokens; checks browser origins on state-changing requests; and never returns account email addresses from the public donor search.

## Project checks

Run the frontend lint and production build from the project root:

```powershell
npm run lint
npm run build
```

Run `cargo check` from `server` to check the Rust API without starting the database-backed service.

## Main API routes

| Method | Route | Access |
| --- | --- | --- |
| GET | `/api/health` | Public |
| POST | `/api/auth/register` | Public |
| POST | `/api/auth/login` | Public |
| GET | `/api/auth/me` | Public |
| POST | `/api/auth/logout` | Public (clears the current session cookie) |
| GET | `/api/donors?blood_group=A%2B&city=Dhaka` | Public |
| PUT | `/api/donors/me` | Signed-in session |
| POST | `/api/requests` | Signed-in session |
| GET | `/api/requests/mine` | Signed-in session |
