import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

const MakerWorkspace = lazy(() => import('./App'))
const AdminPanel = lazy(() => import('./AdminPanel'))
import { supabase } from './lib/supabase'

const APP_BUILD_VERSION = import.meta.env.VITE_APP_VERSION

type VersionStatus = 'checking' | 'current' | 'update' | 'unavailable'

function useAppVersionStatus(): VersionStatus {
  const [status, setStatus] = useState<VersionStatus>('checking')
  useEffect(() => {
    let active = true
    let checking = false
    const checkVersion = async () => {
      if (checking) return
      checking = true
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}version.json?check=${Date.now()}`, { cache: 'no-store', headers: { Accept: 'application/json' } })
        if (!response.ok) throw new Error(`Version check failed: ${response.status}`)
        const latest = await response.json() as { version?: string }
        if (!latest.version || !APP_BUILD_VERSION) throw new Error('Version information is missing')
        if (active) setStatus(latest.version === APP_BUILD_VERSION ? 'current' : 'update')
      } catch (error) {
        console.warn('Tidak dapat memeriksa versi Maker-Pencairan:', error)
        if (active) setStatus('unavailable')
      } finally { checking = false }
    }
    const checkWhenVisible = () => { if (document.visibilityState === 'visible') void checkVersion() }
    void checkVersion()
    const intervalId = window.setInterval(() => void checkVersion(), 60_000)
    document.addEventListener('visibilitychange', checkWhenVisible)
    window.addEventListener('pageshow', checkWhenVisible)
    window.addEventListener('focus', checkWhenVisible)
    return () => {
      active = false
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', checkWhenVisible)
      window.removeEventListener('pageshow', checkWhenVisible)
      window.removeEventListener('focus', checkWhenVisible)
    }
  }, [])
  return status
}

type MakerUser = { id: string; role: 'admin' | 'accountant'; display_name: string }
type AuthState = { token: string; user: MakerUser; mustChange: boolean }
type AuthResponse = {
  ok: boolean
  access_token?: string
  expires_at?: string
  must_change_credential?: boolean
  user?: MakerUser
  error?: string
}

const SESSION_KEY = 'maker-session-token'
const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)[\x21-\x7E]{8,16}$/

async function authRequest(body: Record<string, unknown>, token?: string): Promise<AuthResponse> {
  const { data, error } = await supabase.functions.invoke('maker-auth', {
    body,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined
  })
  if (error || data?.error) {
    const context = (error as unknown as { context?: Response } | null)?.context
    let serverMessage = data?.error
    if (!serverMessage && context instanceof Response) {
      try {
        const payload = await context.clone().json() as { error?: string; message?: string }
        serverMessage = payload.error ?? payload.message
      } catch {
        // Keep the SDK message when the response body is not JSON.
      }
    }
    const authError = new Error(serverMessage ?? error?.message ?? 'Permintaan autentikasi gagal.') as Error & { status?: number }
    authError.status = (error as unknown as { context?: Response } | null)?.context?.status
    throw authError
  }
  return data as AuthResponse
}

function EyeIcon({ visible }: { visible: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{visible && <path d="m4 4 16 16" />}</svg>
}

function PasswordGuidance({ value }: { value: string }) {
  const checks = [{ label: '8 karakter', valid: value.length >= 8 }, { label: 'Huruf', valid: /[A-Za-z]/.test(value) }, { label: 'Angka', valid: /\d/.test(value) }]
  const score = checks.filter((item) => item.valid).length + (/[\W_]/.test(value) ? 1 : 0)
  const strength = !value ? 'Belum diisi' : score <= 1 ? 'Lemah' : score === 2 ? 'Cukup' : score === 3 ? 'Baik' : 'Kuat'
  return <div className="mt-2 space-y-2"><div className="flex h-1.5 gap-1 overflow-hidden rounded-full bg-slate-800">{[1,2,3,4].map((n) => <span key={n} className={`flex-1 rounded-full ${score >= n ? 'bg-emerald-400' : 'bg-slate-800'}`} />)}</div><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] text-slate-500">Kekuatan: {strength}</span><div className="flex flex-wrap gap-x-3">{checks.map((item) => <span key={item.label} className={`text-[11px] ${item.valid ? 'text-emerald-400' : 'text-slate-500'}`}>{item.valid ? '✓' : '○'} {item.label}</span>)}</div></div><p className="mp-auth-hint text-[11px] text-slate-500">8–16 karakter, minimal huruf dan angka. Simbol opsional, tanpa spasi.</p></div>
}
type KitchenOption = { id: string; name: string }

function LoginScreen({ onLogin }: { onLogin: (role: 'admin' | 'accountant', kitchenId: string, password: string) => Promise<void> }) {
  const [role, setRole] = useState<'admin' | 'accountant' | null>(null)
  const [kitchens, setKitchens] = useState<KitchenOption[]>([])
  const [kitchenId, setKitchenId] = useState('')
  const [loadingKitchens, setLoadingKitchens] = useState(false)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [shake, setShake] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    if (role !== 'accountant' || kitchens.length) return
    let active = true
    void authRequest({ action: 'list_kitchens' }).then((result) => {
      if (!active) return
      const items = (result as AuthResponse & { kitchens?: KitchenOption[] }).kitchens ?? []
      setKitchens(items)
      setKitchenId(items[0]?.id ?? '')
      if (!items.length) setError('Belum ada akun dapur aktif yang dapat digunakan.')
    }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : 'Daftar dapur gagal dimuat.')
    }).finally(() => { if (active) setLoadingKitchens(false) })
    return () => { active = false }
  }, [role, kitchens.length])

  async function submit() {
    if (!role) return
    const migrationPin = role === 'admin' && /^\d{8}$/.test(password)
    if (!migrationPin && !PASSWORD_PATTERN.test(password)) {
      setError('Password harus 8–16 karakter, minimal huruf dan angka, tanpa spasi.')
      passwordRef.current?.focus()
      return
    }
    if (role === 'accountant' && !kitchenId) {
      setError('Pilih dapur terlebih dahulu.')
      return
    }
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      await onLogin(role, role === 'accountant' ? kitchenId : '', password)
    } catch (err) {
      const status = (err as Error & { status?: number })?.status
      const rawMessage = err instanceof Error ? err.message : 'Login gagal.'
      const message = status === 401
        ? role === 'admin' ? 'Password Admin salah.' : 'Password salah.'
        : status === 423 ? 'Akses login dapur ini diblokir setelah 5 kali percobaan gagal. Silakan hubungi Admin untuk membuka blokir.' : rawMessage
      setError(message)
      if (role === 'admin' && status === 401) {
        setPassword('')
        setShake(false)
        requestAnimationFrame(() => { setShake(true); passwordRef.current?.focus() })
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <main className="mp-auth-screen mp-auth-login-screen flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <div className="mp-auth-card mp-auth-card--login w-full max-w-md rounded-2xl border border-slate-700/70 bg-slate-900/85 p-6 shadow-xl sm:p-8">
        <div className="mb-7 text-center">
          <p className="mp-auth-title text-lg font-bold tracking-tight text-white">Maker Pencairan</p>
          <h1 className="mp-auth-subtitle mt-1 text-xs font-semibold uppercase tracking-[0.24em] text-emerald-400">LOGIN</h1>
        </div>
        <div className="mp-auth-role-switcher grid grid-cols-2 gap-2 rounded-xl border border-slate-700 bg-slate-950 p-1">
          <button type="button" data-option-button="true" data-selected={role === 'admin'} onClick={() => { setRole('admin'); setLoadingKitchens(false); setError(''); setPassword('') }} className="mp-auth-role-button rounded-lg px-3 py-2.5 text-sm font-semibold">Admin</button>
          <button type="button" data-option-button="true" data-selected={role === 'accountant'} onClick={() => { setRole('accountant'); setLoadingKitchens(kitchens.length === 0); setError(''); setPassword('') }} className="mp-auth-role-button rounded-lg px-3 py-2.5 text-sm font-semibold">Akuntan</button>
        </div>
        <div className={`mp-auth-fields overflow-hidden transition-all duration-300 ease-out ${role ? 'mt-5 max-h-[420px] translate-y-0 opacity-100' : 'max-h-0 translate-y-2 opacity-0'}`}>
          {role && (
            <form onSubmit={(event) => { event.preventDefault(); void submit() }} className="mp-auth-form space-y-4">
              {role === 'accountant' && (
                <label className="block text-sm font-medium text-slate-300">Pilih dapur
                  <select value={kitchenId} onChange={(event) => { setKitchenId(event.target.value); setError('') }} disabled={loadingKitchens || kitchens.length === 0} className="mp-auth-kitchen-select mt-1.5 h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white outline-none">
                    {loadingKitchens && <option value="">Memuat dapur...</option>}
                    {!loadingKitchens && !kitchens.length && <option value="">Tidak ada akun dapur aktif</option>}
                    {kitchens.map((kitchen) => <option key={kitchen.id} value={kitchen.id}>{kitchen.name}</option>)}
                  </select>
                </label>
              )}
              <label className="block text-sm font-medium text-slate-300">{role === 'admin' ? 'Password Admin' : 'Password'}
                <div className="relative mt-1.5">
                  <input ref={passwordRef} type={showPassword ? 'text' : 'password'} autoComplete="current-password" required minLength={8} maxLength={16} value={password}
                    onChange={(event) => { setPassword(event.target.value.slice(0, 16)); setError('') }}
                    onAnimationEnd={() => setShake(false)}
                    placeholder="Masukkan password"
                    className={`mp-auth-password-input h-11 w-full rounded-lg border bg-slate-950 py-2 pl-3 pr-20 text-sm text-white outline-none transition-colors ${error ? 'border-rose-500' : 'border-slate-700 '} ${shake ? 'maker-pin-shake' : ''}`} />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'} className="mp-auth-eye-button absolute inset-y-1 right-1 grid w-10 place-items-center rounded-md border-0 text-slate-300 shadow-none"><EyeIcon visible={showPassword} /></button>
                </div>
              </label>
              {role !== 'admin' && <p className="mp-auth-hint text-[11px] text-slate-500">8–16 karakter, minimal huruf dan angka. Simbol opsional, tanpa spasi.</p>}
              {error && <p role="alert" className="mp-auth-error rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
              {busy && <p className="mp-auth-loading text-center text-xs text-emerald-400">Memverifikasi...</p>}
              <button type="submit" data-button-kind="primary" disabled={busy || (role === 'accountant' && (!kitchenId || loadingKitchens)) || (!PASSWORD_PATTERN.test(password) && !(role === 'admin' && /^\d{8}$/.test(password)))} className="mp-auth-submit h-11 w-full rounded-lg text-sm font-semibold disabled:opacity-40">{busy ? 'Memverifikasi...' : 'Masuk'}</button>

            </form>
          )}
        </div>
        {!role && <p className="mp-auth-hint mt-4 text-center text-xs text-slate-500">Pilih jenis akun untuk melanjutkan.</p>}
      </div>
    </main>
  )
}

function ChangePasswordScreen({ onSave }: { onSave: (password: string, confirmPassword: string) => Promise<void> }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!PASSWORD_PATTERN.test(password)) { setError('Password harus 8–16 karakter tanpa spasi.'); return }
    if (password !== confirm) { setError('Konfirmasi password belum sama.'); return }
    setBusy(true)
    setError('')
    try {
      await onSave(password, confirm)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password belum berhasil diganti.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mp-auth-screen mp-auth-change-screen flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <div className="mp-auth-card w-full max-w-md rounded-2xl border border-slate-700/70 bg-slate-900/85 p-6 shadow-xl sm:p-8">
        <p className="mp-auth-subtitle text-xs font-semibold uppercase tracking-[0.18em] text-teal-300">Keamanan akun</p>
        <h1 className="mp-auth-title mt-2 text-2xl font-bold">Buat password baru</h1>
        
        <form onSubmit={(event) => void submit(event)} className="mp-auth-form mt-6 space-y-4">
          <label className="block text-sm font-medium text-slate-300">Password baru
            <div className="relative mt-1.5">
              <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={16} required value={password} onChange={(event) => setPassword(event.target.value.slice(0, 16))} className="mp-auth-password-input h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 pr-20 text-sm text-white outline-none" />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'} className="mp-auth-eye-button absolute inset-y-1 right-1 grid w-10 place-items-center rounded-md border-0 text-slate-300 shadow-none"><EyeIcon visible={showPassword} /></button>
            </div>
          </label>
          <label className="block text-sm font-medium text-slate-300">Ulangi password baru
            <div className="relative mt-1.5">
              <input type={showConfirm ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={16} required value={confirm} onChange={(event) => setConfirm(event.target.value.slice(0, 16))} className="mp-auth-password-input h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 pr-20 text-sm text-white outline-none" />
              <button type="button" onClick={() => setShowConfirm((value) => !value)} aria-label={showConfirm ? 'Sembunyikan password' : 'Tampilkan password'} className="mp-auth-eye-button absolute inset-y-1 right-1 grid w-10 place-items-center rounded-md border-0 text-slate-300 shadow-none"><EyeIcon visible={showConfirm} /></button>
            </div>
          </label>
          <PasswordGuidance value={password} />
          {error && <p role="alert" className="mp-auth-error rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
          <button type="submit" data-button-kind="primary" disabled={busy || !PASSWORD_PATTERN.test(password) || confirm !== password} className="mp-auth-submit h-11 w-full rounded-lg text-sm font-semibold disabled:opacity-40">{busy ? 'Menyimpan...' : 'Simpan Password'}</button>
        </form>

      </div>
    </main>
  )
}

export default function AuthApp() {
  const versionStatus = useAppVersionStatus()
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [checking, setChecking] = useState(true)
  const [view, setView] = useState<'workspace' | 'ops-real' | 'history' | 'admin'>('workspace')

  useEffect(() => {
    let active = true
    const restore = async () => {
      const token = window.sessionStorage.getItem(SESSION_KEY)
      if (!token) { if (active) setChecking(false); return }
      try {
        const result = await authRequest({ action: 'session' }, token)
        if (!active) return
        if (!result.user) throw new Error('Sesi tidak valid.')
        setAuth({ token, user: result.user, mustChange: Boolean(result.must_change_credential) })
        setView('workspace')
      } catch {
        window.sessionStorage.removeItem(SESSION_KEY)
      } finally {
        if (active) setChecking(false)
      }
    }
    void restore()
    return () => { active = false }
  }, [])

  const login = useCallback(async (role: 'admin' | 'accountant', kitchenId: string, password: string) => {
    const result = await authRequest({ action: 'login', role, kitchen_id: kitchenId || undefined, password })
    if (!result.access_token || !result.user) throw new Error('Respons login tidak lengkap.')
    window.sessionStorage.setItem(SESSION_KEY, result.access_token)
    setAuth({ token: result.access_token, user: result.user, mustChange: Boolean(result.must_change_credential) })
    setView('workspace')
  }, [])

  async function changePassword(password: string, confirmPassword: string) {
    if (!auth) return
    await authRequest({ action: 'change_password', new_password: password, confirm_password: confirmPassword }, auth.token)
    setAuth((current) => current ? { ...current, mustChange: false } : current)
  }

  function logout() {
    const token = auth?.token
    window.sessionStorage.removeItem(SESSION_KEY)
    setAuth(null)
    setView('workspace')
    if (token) void authRequest({ action: 'logout' }, token).catch(() => undefined)
  }

  if (checking) {
    return <main className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">Memeriksa sesi...</main>
  }
  if (!auth) return <LoginScreen onLogin={login} />
  if (auth.mustChange) return <ChangePasswordScreen onSave={changePassword} />

  const isAdmin = auth.user.role === 'admin'
  const displayName = isAdmin ? 'Admin' : auth.user.display_name

  return (
    <div className="mp-app-shell mp-command-shell min-h-screen bg-slate-950 text-white">
      <aside className="mp-command-sidebar">
        <button type="button" className="mp-command-brand mp-command-brand-icon-only" onClick={() => setView('workspace')} aria-label="Ke Pencairan">
          <span className="mp-command-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="3" width="16" height="18" rx="2" />
              <path d="M8 8h8M8 12h8M8 16h5" />
            </svg>
          </span>
        </button>
        <nav className="mp-command-nav" aria-label="Navigasi utama">
          <button type="button" data-active={view === 'workspace'} aria-current={view === 'workspace' ? 'page' : undefined} onClick={() => setView('workspace')}>Pencairan</button>
          <button type="button" data-active={view === 'ops-real'} aria-current={view === 'ops-real' ? 'page' : undefined} onClick={() => setView('ops-real')}>Operasional Real</button>
          <button type="button" data-active={view === 'history'} aria-current={view === 'history' ? 'page' : undefined} onClick={() => setView('history')}>Riwayat</button>
          {isAdmin && <button type="button" data-active={view === 'admin'} aria-current={view === 'admin' ? 'page' : undefined} onClick={() => setView('admin')}>Admin Panel</button>}
        </nav>
        <div className={`mp-command-version-status is-${versionStatus}`} role="status" aria-live="polite">
          {versionStatus === 'current' ? 'Versi Terbaru' : versionStatus === 'checking' ? 'Memeriksa Versi' : versionStatus === 'unavailable' ? 'Status Versi Tidak Tersedia' : null}
        </div>
      </aside>
      <div className="mp-command-main">
        {versionStatus === 'update' && (
          <section className="mp-update-banner" role="status" aria-live="polite">
            <div className="mp-update-banner-copy">
              <span className="mp-update-banner-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 7v5h-5" /><path d="M4.9 9a7.5 7.5 0 0 1 12.6-3L20 8M4 17v-5h5" /><path d="M19.1 15a7.5 7.5 0 0 1-12.6 3L4 16" /></svg>
              </span>
              <span className="mp-update-banner-text">
                <strong>Ada update dikit yak..</strong>
                <small>Versi baru sudah tersedia. Simpan pekerjaan sebelum memperbarui aplikasi.</small>
              </span>
            </div>
            <button type="button" className="mp-update-banner-action" onClick={() => {
              if (window.confirm('Pastikan semua pekerjaan dan transaksi sudah disimpan. Perbarui aplikasi ke versi terbaru sekarang?')) {
                window.location.reload()
              }
            }}>Update <span aria-hidden="true">→</span></button>
          </section>
        )}
        <header className="mp-command-topbar">
          <div className={`mp-command-user ${isAdmin ? "mp-command-user--admin" : ""}`}>
            <span className="mp-command-avatar" aria-hidden="true">
              {isAdmin ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 19 6v5c0 4.7-3 8-7 10-4-2-7-5.3-7-10V6l7-3Z" /><path d="m9 12 2 2 4-4" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="3.25" /><path d="M5 20c.7-3.4 3.2-5.2 7-5.2s6.3 1.8 7 5.2" /></svg>
              )}
            </span>
            <span className="mp-command-user-copy"><strong>{displayName}</strong>{!isAdmin && <small>AKUNTAN</small>}</span>
            <button type="button" onClick={() => void logout()} className="mp-command-logout">Keluar</button>
          </div>
        </header>
        {(view === 'workspace' || view === 'ops-real' || view === 'history') && <div className="mp-command-page-container mp-command-workspace"><Suspense fallback={<div className="flex min-h-[40vh] items-center justify-center text-sm text-slate-400">Memuat modul pencairan...</div>}>{isAdmin ? <MakerWorkspace token={auth.token} role="admin" page={view} onNavigate={(page) => setView(page)} /> : <MakerWorkspace fixedKitchen token={auth.token} role="accountant" page={view} onNavigate={setView} />}</Suspense></div>}
        {view === 'admin' && isAdmin && <div className="mp-command-page-container mp-command-admin"><Suspense fallback={<div className="flex min-h-[40vh] items-center justify-center text-sm text-slate-400">Memuat panel admin...</div>}><AdminPanel token={auth.token} /></Suspense></div>}
      </div>
    </div>
  )
}
