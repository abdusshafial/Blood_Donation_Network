import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  Droplet,
  Heart,
  HeartHandshake,
  LoaderCircle,
  LockKeyhole,
  MapPin,
  Menu,
  Search,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react'
import './App.css'

const bloodGroups = ['A+', 'A−', 'B+', 'B−', 'AB+', 'AB−', 'O+', 'O−']

type Donor = {
  id: string
  name: string
  blood_group: string
  city: string
}

type User = { id: string; email: string }
type BloodRequest = {
  id: string
  blood_group: string
  city: string
  units: number
  notes: string | null
  status: string
  created_at: string
}
type ModalName = 'login' | 'register' | 'donor' | 'request' | 'requests' | null

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(body.error ?? 'Something went wrong. Please try again.')
  }
  return body as T
}

function formatRequestDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
}

function formatRequestStatus(value: string) {
  return value.charAt(0).toLocaleUpperCase() + value.slice(1)
}

function App() {
  const [modal, setModal] = useState<ModalName>(null)
  const [user, setUser] = useState<User | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [bloodGroup, setBloodGroup] = useState('')
  const [city, setCity] = useState('')
  const [donors, setDonors] = useState<Donor[]>([])
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [authLoading, setAuthLoading] = useState(false)
  const [saveLoading, setSaveLoading] = useState(false)
  const [signOutLoading, setSignOutLoading] = useState(false)
  const [requestsLoading, setRequestsLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [myRequests, setMyRequests] = useState<BloodRequest[]>([])
  const searchController = useRef<AbortController | null>(null)

  useEffect(() => {
    api<{ user: User | null }>('/auth/me')
      .then(({ user: currentUser }) => setUser(currentUser))
      .catch(() => setUser(null))
  }, [])

  useEffect(() => {
    if (!modal) return
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setModal(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [modal])

  async function searchDonors(event?: FormEvent) {
    event?.preventDefault()
    searchController.current?.abort()
    const controller = new AbortController()
    searchController.current = controller
    setLoading(true)
    setSearched(true)
    setNotice('')
    const params = new URLSearchParams()
    if (bloodGroup) params.set('blood_group', bloodGroup)
    if (city.trim()) params.set('city', city.trim())
    try {
      const result = await api<{ donors: Donor[] }>(`/donors?${params.toString()}`, { signal: controller.signal })
      setDonors(result.donors)
    } catch (error) {
      if (controller.signal.aborted) return
      setDonors([])
      setNotice(error instanceof Error ? error.message : 'Could not load donors.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  async function signOut() {
    if (signOutLoading) return
    setSignOutLoading(true)
    try {
      await api('/auth/logout', { method: 'POST' })
      setUser(null)
      setNotice('You have been signed out.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not sign out.')
    } finally {
      setSignOutLoading(false)
    }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (authLoading) return
    setAuthLoading(true)
    const formData = new FormData(event.currentTarget)
    const isRegister = modal === 'register'
    try {
      const result = await api<{ user: User }>(`/auth/${isRegister ? 'register' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({
          email: formData.get('email'),
          password: formData.get('password'),
        }),
      })
      setUser(result.user)
      setModal(isRegister ? 'donor' : null)
      setNotice(isRegister ? 'Your account is ready. Add a donor profile to get started.' : 'Welcome back.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not sign in.')
    } finally {
      setAuthLoading(false)
    }
  }

  async function submitProtectedForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saveLoading) return
    setSaveLoading(true)
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form).entries())
    const isDonor = modal === 'donor'
    try {
      await api(isDonor ? '/donors/me' : '/requests', {
        method: isDonor ? 'PUT' : 'POST',
        body: JSON.stringify(isDonor ? values : { ...values, units: Number(values.units) }),
      })
      setModal(null)
      setNotice(isDonor ? 'Your donor profile is saved.' : 'Your blood request has been submitted.')
      if (searched) void searchDonors()
      if (!isDonor) void loadRequests()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save your information.')
    } finally {
      setSaveLoading(false)
    }
  }

  async function loadRequests() {
    if (requestsLoading) return
    setRequestsLoading(true)
    try {
      const result = await api<{ requests: BloodRequest[] }>('/requests/mine')
      setMyRequests(result.requests)
      setNotice('')
      setModal('requests')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load your requests.')
    } finally {
      setRequestsLoading(false)
    }
  }

  function openProtectedModal(name: 'donor' | 'request') {
    setModal(user ? name : 'login')
    if (!user) setNotice('Please sign in first to continue.')
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="site-header">
        <a className="brand" href="#main-content" aria-label="LifeDrop home">
          <span className="brand-mark"><Droplet size={20} fill="currentColor" /></span>
          <span>life<span className="brand-light">drop</span></span>
        </a>
        <button type="button" className="mobile-menu" aria-label="Toggle navigation" aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X size={21} /> : <Menu size={21} />}
        </button>
        <nav id="main-navigation" className={menuOpen ? 'main-nav is-open' : 'main-nav'} aria-label="Main navigation">
          <a href="#how-it-works" onClick={() => setMenuOpen(false)}>How it works</a>
          <a href="#find-donors" onClick={() => setMenuOpen(false)}>Find a donor</a>
          <a href="#impact" onClick={() => setMenuOpen(false)}>Our impact</a>
          {user && <button className="nav-action" disabled={requestsLoading} onClick={() => { setMenuOpen(false); void loadRequests() }}>{requestsLoading ? 'Loading requests…' : 'My requests'}</button>}
        </nav>
        <div className="header-actions">
          {user ? (
            <>
              <span className="signed-in"><span className="online-dot" /> Signed in</span>
              <button className="sign-in" onClick={loadRequests} disabled={requestsLoading}>{requestsLoading ? 'Loading requests…' : 'My requests'}</button>
              <button className="button button-outline button-small" onClick={signOut} disabled={signOutLoading} aria-busy={signOutLoading}>{signOutLoading ? 'Signing out…' : 'Sign out'}</button>
            </>
          ) : (
            <>
              <button className="sign-in" onClick={() => { setNotice(''); setModal('login') }}>Sign in</button>
              <button className="button button-dark button-small" onClick={() => { setNotice(''); setModal('register') }}>
                Join as donor <ArrowUpRight size={15} />
              </button>
            </>
          )}
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-line" /> A LITTLE GESTURE. A LIFETIME OF HOPE.</div>
            <h1>Give blood.<br />Give someone<br /><span>a tomorrow.</span></h1>
            <p className="hero-description">A community of everyday heroes, ready to show up when it matters most. Your next small act could mean everything.</p>
            <div className="hero-actions">
              <button className="button button-red" onClick={() => document.getElementById('find-donors')?.scrollIntoView({ behavior: 'smooth' })}>
                Find a blood donor <ArrowRight size={17} />
              </button>
              <button className="button button-quiet" onClick={() => openProtectedModal('donor')}>
                Become a donor <span className="round-arrow"><ArrowUpRight size={15} /></span>
              </button>
            </div>
            <div className="hero-social-proof">
              <div className="avatar-stack" aria-hidden="true">
                <span className="avatar avatar-one">S</span><span className="avatar avatar-two">A</span><span className="avatar avatar-three">R</span><span className="avatar avatar-four">M</span>
              </div>
              <div><strong>Good things start with people like you.</strong><span>Join a caring community near you.</span></div>
            </div>
          </div>
          <div className="hero-art" role="img" aria-label="Illustration of a blood donation">
            <div className="art-topline"><span>THE GIFT OF LIFE</span><span>01 / 03</span></div>
            <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
            <div className="sun-disc" />
            <div className="drop-illustration"><Droplet size={98} strokeWidth={1.2} fill="currentColor" /></div>
            <div className="art-heart"><Heart size={25} fill="currentColor" /></div>
            <div className="art-sticker"><Sparkles size={15} /><span>It starts<br />with you.</span></div>
            <div className="art-caption"><span className="caption-dot" /><span>ONE DONATION CAN SAVE<br /><strong>UP TO THREE LIVES</strong></span></div>
            <div className="art-bottomline"><span>PASS IT ON</span><ArrowDown size={16} /></div>
          </div>
        </section>

        <section className="trust-strip" aria-label="Our mission">
          <div className="trust-item"><HeartHandshake size={20} /><span>People helping people</span></div>
          <span className="trust-divider" />
          <div className="trust-item"><ShieldCheck size={20} /><span>Private by design</span></div>
          <span className="trust-divider" />
          <div className="trust-item"><MapPin size={20} /><span>Local when it matters</span></div>
          <div className="trust-note">A safer, kinder way to find help.</div>
        </section>

        <section className="search-section" id="find-donors">
          <div className="section-heading">
            <div><div className="eyebrow"><span className="eyebrow-line" /> FIND YOUR COMMUNITY</div><h2>Help is closer<br className="mobile-break" /> than you think.</h2></div>
            <p>Search registered donors by blood group and city. Donor contact details are never shown publicly.</p>
          </div>
          <form className="search-card" role="search" onSubmit={searchDonors}>
            <label className="search-field">
              <span className="field-icon"><Droplet size={18} /></span>
              <span className="field-copy"><span>Blood group</span>
                <select aria-label="Blood group" value={bloodGroup} onChange={(event) => setBloodGroup(event.target.value)}>
                  <option value="">All blood groups</option>
                  {bloodGroups.map((group) => <option key={group} value={group}>{group}</option>)}
                </select>
              </span><ChevronDown className="select-chevron" size={16} />
            </label>
            <span className="search-separator" />
            <label className="search-field location-field">
              <span className="field-icon"><MapPin size={18} /></span>
              <span className="field-copy"><span>Your city</span><input aria-label="Your city" name="city" type="search" autoComplete="address-level2" placeholder="e.g. Dhaka" value={city} onChange={(event) => setCity(event.target.value)} maxLength={100} /></span>
            </label>
            <button type="submit" className="button button-red search-button" disabled={loading}>
              {loading ? <LoaderCircle size={17} className="spin" /> : <Search size={17} />} Search donors
            </button>
          </form>
          {notice && <div className="notice" role="status">{notice}</div>}
          {searched && (
            <div className="donor-results" aria-live="polite">
              <div className="results-heading"><h3>{loading ? 'Looking for donors…' : `${donors.length} ${donors.length === 1 ? 'donor' : 'donors'} found`}</h3><span>Only public profile information is shown.</span></div>
              {donors.length > 0 ? <div className="donor-grid">
                {donors.map((donor) => <article className="donor-card" key={donor.id}>
                  <span className="blood-badge">{donor.blood_group}</span>
                  <div><h4>{donor.name}</h4><p><MapPin size={14} /> {donor.city}</p></div>
                  <button className="icon-button" aria-label={`Open blood request form near ${donor.city}`} onClick={() => openProtectedModal('request')}><ArrowUpRight size={17} /></button>
                </article>)}
              </div> : !loading && <div className="empty-results"><Search size={20} /><span>{notice ? 'The donor directory is unavailable right now.' : 'No matches just yet. Try another blood group or city.'}</span></div>}
            </div>
          )}
        </section>

        <section className="how-section" id="how-it-works">
          <div className="section-heading how-heading">
            <div><div className="eyebrow"><span className="eyebrow-line" /> SIMPLE BY NATURE</div><h2>Three steps.<br />One big difference.</h2></div>
            <button className="text-link" onClick={() => openProtectedModal('request')}>Need blood now? <ArrowUpRight size={16} /></button>
          </div>
          <div className="steps-grid">
            <article className="step-card"><span className="step-number">01</span><div className="step-icon"><UserRound size={20} /></div><h3>Show up as you are.</h3><p>Create a secure account and tell your community a little about yourself.</p></article>
            <article className="step-card"><span className="step-number">02</span><div className="step-icon step-icon-red"><Search size={20} /></div><h3>Find your people.</h3><p>Search for local donors by blood group. No personal contact details exposed.</p></article>
            <article className="step-card"><span className="step-number">03</span><div className="step-icon step-icon-cream"><Heart size={20} /></div><h3>Be someone's hope.</h3><p>Reach out when it works for you. Every donation is completely voluntary.</p></article>
          </div>
        </section>

        <section className="impact-section" id="impact">
          <div className="impact-copy"><div className="eyebrow eyebrow-light"><span className="eyebrow-line" /> SMALL ACT. RIPPLE EFFECT.</div><h2>It takes a moment<br />to make a lifetime.</h2><p>Every two seconds, someone somewhere needs blood. The right match, at the right moment, can change a whole family's story.</p><button className="button button-light" onClick={() => openProtectedModal('donor')}>Be part of the good <ArrowRight size={17} /></button></div>
          <div className="impact-number"><span>1</span><div className="number-rule" /><p>donation<br /><strong>3 lives</strong></p><span className="impact-sparkle"><Sparkles size={23} /></span></div>
          <div className="impact-watermark"><Droplet size={240} fill="currentColor" /></div>
        </section>

        <section className="privacy-section">
          <div className="privacy-icon"><LockKeyhole size={21} /></div>
          <div><h3>Your information stays yours.</h3><p>We only show a donor's name, blood group, and city in search. Email addresses and contact details are never made public.</p></div>
          <div className="privacy-check"><Check size={16} /> Private by default</div>
        </section>
      </main>

      <footer className="site-footer">
        <a className="brand footer-brand" href="#main-content"><span className="brand-mark"><Droplet size={18} fill="currentColor" /></span><span>life<span className="brand-light">drop</span></span></a>
        <span className="footer-note">Made with care, for the moments that matter.</span>
        <a className="footer-help" href="#how-it-works"><CircleHelp size={15} /> How to help</a>
        <span className="footer-copy">© {new Date().getFullYear()} LifeDrop</span>
      </footer>

      {modal && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null) }}>
        <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <button className="modal-close" aria-label="Close dialog" onClick={() => setModal(null)}><X size={20} /></button>
          <div className="modal-mark"><Droplet size={21} fill="currentColor" /></div>
          {(modal === 'login' || modal === 'register') ? <>
            <div className="eyebrow"><span className="eyebrow-line" /> YOUR COMMUNITY IS HERE</div>
            <h2 id="modal-title">{modal === 'register' ? 'A little good starts here.' : 'Welcome back.'}</h2>
            <p className="modal-description">{modal === 'register' ? 'Create your secure account to join the LifeDrop community.' : 'Sign in to manage your donor profile and blood requests.'}</p>
            <form className="modal-form" aria-busy={authLoading} onSubmit={submitAuth}>
              <label>Email address<input name="email" type="email" autoComplete="email" autoFocus required maxLength={254} placeholder="you@example.com" /></label>
              <label>Password<input name="password" type="password" autoComplete={modal === 'register' ? 'new-password' : 'current-password'} required minLength={10} maxLength={128} placeholder="At least 10 characters" /></label>
              {notice && <div className="form-error" role="alert">{notice}</div>}
              <button className="button button-red modal-submit" type="submit" disabled={authLoading}>{authLoading ? <LoaderCircle size={17} className="spin" /> : modal === 'register' ? 'Create my account' : 'Sign in'} {!authLoading && <ArrowRight size={17} />}</button>
            </form>
            <p className="modal-switch">{modal === 'register' ? 'Already part of the community?' : 'New to LifeDrop?'} <button onClick={() => { setNotice(''); setModal(modal === 'register' ? 'login' : 'register') }}>{modal === 'register' ? 'Sign in' : 'Create an account'}</button></p>
          </> : modal === 'requests' ? <>
            <div className="eyebrow"><span className="eyebrow-line" /> YOUR COMMUNITY ACTIVITY</div>
            <h2 id="modal-title">Your blood requests.</h2>
            <p className="modal-description">A private list of requests created from your account.</p>
            {myRequests.length ? <div className="request-list">
              {myRequests.map((request) => <article className="request-row" key={request.id}>
                <span className="blood-badge">{request.blood_group}</span>
                <div><h4>{request.city} · {request.units} {request.units === 1 ? 'unit' : 'units'}</h4><p>{formatRequestDate(request.created_at)} · {formatRequestStatus(request.status)}</p></div>
              </article>)}
            </div> : <div className="empty-results"><Heart size={18} /><span>You have not made a blood request yet.</span></div>}
            <button className="button button-red modal-submit" onClick={() => setModal('request')}>Create a request <ArrowRight size={17} /></button>
          </> : <>
            <div className="eyebrow"><span className="eyebrow-line" /> {modal === 'donor' ? 'YOUR GIFT, YOUR CHOICE' : 'HELP SOMEONE FIND HOPE'}</div>
            <h2 id="modal-title">{modal === 'donor' ? 'Become a donor.' : 'Make a blood request.'}</h2>
            <p className="modal-description">{modal === 'donor' ? 'Only your name, blood group, and city appear in search.' : 'Share the details needed to help your community respond.'}</p>
            <form className="modal-form" aria-busy={saveLoading} onSubmit={submitProtectedForm}>
              {modal === 'donor' ? <>
                <label>Your name<input name="name" autoComplete="name" required maxLength={100} placeholder="How should we call you?" /></label>
                <label>Blood group<select name="blood_group" required defaultValue=""><option value="" disabled>Select blood group</option>{bloodGroups.map((group) => <option key={group} value={group}>{group}</option>)}</select></label>
                <label>City<input name="city" autoComplete="address-level2" required maxLength={100} placeholder="Where are you based?" /></label>
              </> : <>
                <label>Blood group needed<select name="blood_group" required defaultValue=""><option value="" disabled>Select blood group</option>{bloodGroups.map((group) => <option key={group} value={group}>{group}</option>)}</select></label>
                <label>City<input name="city" autoComplete="address-level2" required maxLength={100} placeholder="Where is help needed?" /></label>
                <label>Units needed<input name="units" type="number" min="1" max="20" required placeholder="1" /></label>
                <label>Additional details <span className="optional-label">(optional)</span><textarea name="notes" rows={3} maxLength={1000} placeholder="Anything else donors should know?" /></label>
              </>}
              {notice && <div className="form-error" role="alert">{notice}</div>}
              <button className="button button-red modal-submit" type="submit" disabled={saveLoading}>{saveLoading ? <LoaderCircle size={17} className="spin" /> : modal === 'donor' ? 'Save donor profile' : 'Submit request'} {!saveLoading && <ArrowRight size={17} />}</button>
            </form>
          </>}
        </section>
      </div>}
    </div>
  )
}

export default App
