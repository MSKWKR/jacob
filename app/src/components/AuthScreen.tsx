import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../lib/api'
import {
  checkEmailVerified,
  consumeVerificationEmailNotice,
  hasVerificationEmailNotice,
  resendVerificationEmail,
  sendPasswordReset,
  signIn,
  signOut,
  signUp,
} from '../lib/firebaseAuth'
import { t } from '../lib/locale'
import { syncNow } from '../lib/sync'
import { toFormError } from './errors'
import { keepImeEnter } from './keepImeEnter'

type Mode = 'signin' | 'signup' | 'reset'
type VerifyAction = 'verify' | 'resend' | 'signout' | null

const AUTO_CHECK_BASE_COOLDOWN_MS = 2_000
const AUTO_CHECK_MAX_COOLDOWN_MS = 32_000
const MAX_AUTO_CHECKS = 5

function errorMessage(failure: unknown): string {
  if (failure instanceof ApiError && failure.kind === 'unreachable' && failure.source === 'server') {
    return t(
      'Server unreachable. Turn on Tailscale and try again.',
      '無法連上伺服器。請開啟 Tailscale 後再試一次。',
    )
  }
  return toFormError(failure).message
}

function verifyErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError && failure.kind === 'unauthorized') {
    return t(
      'Your session expired. Sign out and sign in again.',
      '登入狀態已過期。請先登出再重新登入。',
    )
  }
  return errorMessage(failure)
}

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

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

        <form onKeyDown={keepImeEnter} onSubmit={submit} noValidate>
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
  const [action, setAction] = useState<VerifyAction>(null)
  const [error, setError] = useState(() =>
    hasVerificationEmailNotice()
      ? t(
          'Your account was created, but we could not send the verification email. Tap "Resend verification email" below.',
          '帳號已建立，但目前無法寄出驗證信。請點擊下方的「重新寄送驗證信」。',
        )
      : '',
  )
  const [notice, setNotice] = useState('')
  const [feedbackKey, setFeedbackKey] = useState(0)

  const actionRef = useRef<VerifyAction>(null)
  const checkAttemptRef = useRef(0)
  const controllerRef = useRef<AbortController | null>(null)
  const silentControllerRef = useRef<AbortController | null>(null)
  const nextAutoCheckAtRef = useRef(0)
  const autoCheckCountRef = useRef(0)
  const autoCheckStoppedRef = useRef(false)
  const signingOutRef = useRef(false)
  const mountedRef = useRef(true)

  function setActiveAction(next: VerifyAction) {
    actionRef.current = next
    setAction(next)
  }

  useEffect(() => {
    mountedRef.current = true
    consumeVerificationEmailNotice()

    const runQuietCheck = () => {
      if (document.visibilityState !== 'visible') return
      if (
        signingOutRef.current ||
        autoCheckStoppedRef.current ||
        actionRef.current !== null ||
        silentControllerRef.current !== null
      ) {
        return
      }
      if (autoCheckCountRef.current >= MAX_AUTO_CHECKS) return
      const now = Date.now()
      if (now < nextAutoCheckAtRef.current) return

      const attempt = autoCheckCountRef.current + 1
      autoCheckCountRef.current = attempt
      const delay = Math.min(AUTO_CHECK_BASE_COOLDOWN_MS * 2 ** (attempt - 1), AUTO_CHECK_MAX_COOLDOWN_MS)
      nextAutoCheckAtRef.current = now + delay

      const controller = new AbortController()
      silentControllerRef.current = controller
      void checkEmailVerified(controller.signal)
        .then(async (ok) => {
          if (ok && !signingOutRef.current) {
            await syncNow()
          }
        })
        .catch((failure: unknown) => {
          // Stop background polling on terminal auth/rate-limit errors; never overwrite manual alerts.
          if (
            !controller.signal.aborted &&
            failure instanceof ApiError &&
            (failure.kind === 'unauthorized' || failure.kind === 'busy')
          ) {
            autoCheckStoppedRef.current = true
          }
        })
        .finally(() => {
          if (silentControllerRef.current === controller) {
            silentControllerRef.current = null
          }
        })
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') runQuietCheck()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', runQuietCheck)
    return () => {
      mountedRef.current = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', runQuietCheck)
      controllerRef.current?.abort()
      controllerRef.current = null
      silentControllerRef.current?.abort()
      silentControllerRef.current = null
    }
  }, [])

  async function runAction(kind: 'verify' | 'resend', work: (signal: AbortSignal) => Promise<void>) {
    if (actionRef.current !== null) return
    silentControllerRef.current?.abort()
    silentControllerRef.current = null
    const controller = new AbortController()
    controllerRef.current = controller
    setError('')
    setNotice('')
    setActiveAction(kind)
    try {
      await work(controller.signal)
    } catch (failure) {
      if (controller.signal.aborted || !mountedRef.current) return
      setFeedbackKey((k) => k + 1)
      setError(verifyErrorMessage(failure))
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        if (mountedRef.current && actionRef.current === kind) {
          setActiveAction(null)
        }
      }
    }
  }

  function verify() {
    autoCheckCountRef.current = 0
    autoCheckStoppedRef.current = false
    nextAutoCheckAtRef.current = Date.now() + AUTO_CHECK_BASE_COOLDOWN_MS
    return runAction('verify', async (signal) => {
      const ok = await checkEmailVerified(signal)
      if (ok) {
        if (!signingOutRef.current) await syncNow()
        return
      }
      if (signal.aborted || !mountedRef.current) return
      const nextAttempt = checkAttemptRef.current + 1
      checkAttemptRef.current = nextAttempt
      setFeedbackKey((k) => k + 1)
      setNotice(
        nextAttempt === 1
          ? t(
              'Your email is not verified yet. Open the link in your inbox, then tap again.',
              '信箱尚未驗證完成。請先點擊收件匣中的驗證連結，再點一次這裡。',
            )
          : t(
              'Still not verified yet. Make sure the confirmation page finished loading in your browser, then tap again.',
              '信箱仍尚未完成驗證。請確認瀏覽器中的驗證頁面已完全載入，再點一次這裡。',
            ),
      )
    })
  }

  function resend() {
    return runAction('resend', async (signal) => {
      await resendVerificationEmail(signal)
      if (signal.aborted || !mountedRef.current) return
      setFeedbackKey((k) => k + 1)
      setNotice(
        t(
          'Verification email sent again. Check your inbox and spam folder.',
          '已重新寄出驗證信，請檢查收件匣與垃圾郵件匣。',
        ),
      )
    })
  }

  async function leave() {
    if (actionRef.current === 'signout') return
    signingOutRef.current = true
    controllerRef.current?.abort()
    controllerRef.current = null
    silentControllerRef.current?.abort()
    silentControllerRef.current = null
    setActiveAction('signout')
    try {
      await signOut()
    } finally {
      if (mountedRef.current) {
        signingOutRef.current = false
        setActiveAction(null)
      }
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
          <p key={`err-${feedbackKey}`} className="error confirm-reveal" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p key={`msg-${feedbackKey}`} className="report confirm-reveal" role="status">
            {notice}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={action !== null}
            aria-busy={action === 'verify'}
            onClick={() => void verify()}
          >
            {action === 'verify' ? t('Checking…', '檢查中…') : t('I verified my email', '我已驗證信箱')}
          </button>
          <button
            type="button"
            disabled={action !== null}
            aria-busy={action === 'resend'}
            onClick={() => void resend()}
          >
            {action === 'resend'
              ? t('Sending…', '寄送中…')
              : t('Resend verification email', '重新寄送驗證信')}
          </button>
          <button
            type="button"
            className="quiet"
            disabled={action === 'signout'}
            aria-busy={action === 'signout'}
            onClick={() => void leave()}
          >
            {action === 'signout' ? t('Signing out…', '登出中…') : t('Sign out', '登出')}
          </button>
        </div>
      </section>
    </main>
  )
}
