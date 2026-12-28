import { useState, type FormEvent } from 'react'
import { ApiError } from '../lib/api'
import {
  checkEmailVerified,
  openDemoSession,
  resendVerificationEmail,
  sendPasswordReset,
  signIn,
  signOut,
  signUp,
} from '../lib/firebaseAuth'
import { t } from '../lib/locale'
import { syncNow } from '../lib/sync'
import { toFormError } from './errors'

type Mode = 'signin' | 'signup' | 'reset'

function errorMessage(failure: unknown): string {
  if (failure instanceof ApiError && failure.kind === 'unreachable') {
    return t(
      'Server unreachable. Turn on Tailscale and try again.',
      '無法連上伺服器。請開啟 Tailscale 後再試一次。',
    )
  }
  return toFormError(failure).message
}

export function AuthScreen() {
  const demo = import.meta.env.MODE === 'demo'
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submitDemo(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await openDemoSession()
      await syncNow()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      if (mode === 'reset') {
        await sendPasswordReset(email)
        setNotice(
          t(
            'Password reset email sent. Check your inbox and spam folder.',
            '已寄出重設密碼信件，請檢查收件匣與垃圾郵件匣。',
          ),
        )
        return
      }
      if (mode === 'signup') {
        await signUp(email, password)
        setPassword('')
        return
      }
      const { emailVerified } = await signIn(email, password)
      setPassword('')
      if (emailVerified) {
        await syncNow()
      }
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  function switchMode(next: Mode) {
    setMode(next)
    setError('')
    setNotice('')
  }

  if (demo) {
    return (
      <main className="plate auth-plate">
        <section aria-labelledby="auth-heading">
          <h2 id="auth-heading">{t('Try JACOB Demo', '試用 JACOB 測試版')}</h2>
          <p>{t('Try the app with sample expenses.', '使用範例支出試用記帳功能。')}</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <form onSubmit={submitDemo} noValidate>
            <div className="actions">
              <button type="submit" className="primary" disabled={busy}>
                {t('Open demo', '開啟測試版')}
              </button>
            </div>
          </form>
        </section>
      </main>
    )
  }

  const heading =
    mode === 'signup'
      ? t('Create an account', '建立帳號')
      : mode === 'reset'
        ? t('Reset password', '重設密碼')
        : t('Sign in', '登入')

  return (
    <main className="plate auth-plate">
      <section aria-labelledby="auth-heading">
        <div key={mode} className="confirm-reveal">
          <h2 id="auth-heading">{heading}</h2>
          <p className="meta">
            {mode === 'signup'
              ? t(
                  'Each verified email gets its own private ledger.',
                  '每個完成驗證的電子郵件都會擁有獨立的私人帳本。',
                )
              : mode === 'reset'
                ? t(
                    'Enter your email to receive a password reset link.',
                    '輸入您的電子郵件，我們會寄送重設密碼連結。',
                  )
                : t(
                    'Sign in with your verified Firebase account to sync your ledger.',
                    '使用已完成驗證的 Firebase 帳號登入以同步帳本。',
                  )}
          </p>
        </div>

        <form onSubmit={submit} noValidate>
          <label className="field">
            <span>{t('Email', '電子郵件')}</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="email"
              spellCheck={false}
              required
            />
          </label>

          {mode !== 'reset' && (
            <div className="token confirm-reveal">
              <label className="field">
                <span>{t('Password', '密碼')}</span>
                <input
                  type={visible ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  spellCheck={false}
                  required
                />
              </label>
              <button type="button" aria-pressed={visible} onClick={() => setVisible(!visible)}>
                {visible ? t('Hide', '隱藏') : t('Show', '顯示')}
              </button>
            </div>
          )}

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="report" role="status">
              {notice}
            </p>
          )}

          <div className="actions">
            <button
              type="submit"
              className="primary"
              disabled={busy || !email.trim() || (mode !== 'reset' && !password)}
            >
              {busy
                ? t('Please wait…', '處理中…')
                : mode === 'signup'
                  ? t('Create account', '建立帳號')
                  : mode === 'reset'
                    ? t('Send reset email', '寄送重設信')
                    : t('Sign in', '登入')}
            </button>

            {mode === 'signin' && (
              <>
                <button type="button" onClick={() => switchMode('signup')}>
                  {t('Create account', '建立帳號')}
                </button>
                <button type="button" className="quiet" onClick={() => switchMode('reset')}>
                  {t('Forgot password?', '忘記密碼？')}
                </button>
              </>
            )}

            {mode !== 'signin' && (
              <button type="button" onClick={() => switchMode('signin')}>
                {t('Back to sign in', '返回登入')}
              </button>
            )}
          </div>
        </form>
      </section>
    </main>
  )
}

export function VerifyEmailScreen({ email }: { email: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function verify() {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const ok = await checkEmailVerified()
      if (ok) {
        await syncNow()
      } else {
        setNotice(
          t(
            'Your email is not verified yet. Open the link in your inbox, then tap again.',
            '信箱尚未驗證完成。請先點擊收件匣中的驗證連結，再點一次這裡。',
          ),
        )
      }
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await resendVerificationEmail()
      setNotice(
        t(
          'Verification email sent again. Check your inbox and spam folder.',
          '已重新寄出驗證信，請檢查收件匣與垃圾郵件匣。',
        ),
      )
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function leave() {
    setBusy(true)
    try {
      await signOut()
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="plate auth-plate">
      <section aria-labelledby="verify-heading">
        <h2 id="verify-heading">{t('Verify your email', '驗證您的電子郵件')}</h2>
        <p>
          {t(
            `We sent a verification link to ${email}. Open that link, then continue below.`,
            `我們已將驗證連結寄至 ${email}。請開啟信件中的連結，再點下方按鈕繼續。`,
          )}
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="report" role="status">
            {notice}
          </p>
        )}
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void verify()}>
            {busy ? t('Checking…', '檢查中…') : t('I verified my email', '我已驗證信箱')}
          </button>
          <button type="button" disabled={busy} onClick={() => void resend()}>
            {t('Resend verification email', '重新寄送驗證信')}
          </button>
          <button type="button" className="quiet" disabled={busy} onClick={() => void leave()}>
            {t('Sign out', '登出')}
          </button>
        </div>
      </section>
    </main>
  )
}
