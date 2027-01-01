import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { openApp, signInAs } from './phone'

async function signUpAs(page: Page, email: string, password: string): Promise<void> {
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test('sign-up enters Verify your email if sending the verification link fails, and Resend recovers', async ({
  page,
  server,
}) => {
  const email = 'transient@example.com'
  server.firebase.failNext('/v1/accounts:sendOobCode', 500, 'INTERNAL_ERROR')

  await signUpAs(page, email, 'secret123')

  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText(
    'Your account was created, but we could not send the verification email.',
  )
  expect(server.firebase.sentEmails).toHaveLength(0)

  const holdResend = server.firebase.holdNext('/v1/accounts:sendOobCode')
  await page.getByRole('button', { name: 'Resend verification email', exact: true }).click()
  await holdResend.arrived

  const resendButton = page.getByRole('button', { name: 'Sending…', exact: true })
  const verifyButton = page.getByRole('button', { name: 'I verified my email', exact: true })
  const signOutButton = page.getByRole('button', { name: 'Sign out', exact: true })
  await expect(resendButton).toBeDisabled()
  await expect(resendButton).toHaveAttribute('aria-busy', 'true')
  await expect(verifyButton).toBeDisabled()
  await expect(verifyButton).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByRole('button', { name: 'Checking…' })).toHaveCount(0)
  await expect(signOutButton).toBeEnabled()

  holdResend.release()

  await expect(page.getByRole('status')).toContainText('Verification email sent again.')
  expect(server.firebase.sentEmails).toContainEqual({ type: 'VERIFY_EMAIL', email })

  server.firebase.verifyEmail(email)
  await verifyButton.click()
  await expect(page.getByRole('tab', { name: 'Entries' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
})

test('repeat taps on I verified my email escalate guidance before unlocking', async ({
  page,
  server,
}) => {
  const email = 'repeat-tap@example.com'
  await signUpAs(page, email, 'secret123')
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()

  const verifyButton = page.getByRole('button', { name: 'I verified my email', exact: true })
  await verifyButton.click()
  await expect(page.getByRole('status')).toHaveText(/Your email is not verified yet/)

  await verifyButton.click()
  await expect(page.getByRole('status')).toHaveText(/Still not verified yet/)

  server.firebase.verifyEmail(email)
  await verifyButton.click()
  await expect(page.getByRole('tab', { name: 'Entries' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
})

test('auto-verifies and unlocks on app resume via visibilitychange and focus', async ({
  page,
  server,
}) => {
  const email = 'resume@example.com'
  await signUpAs(page, email, 'secret123')
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()

  server.firebase.verifyEmail(email)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })

  await expect(page.getByRole('tab', { name: 'Entries' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
})

test('retries token refresh once when /api/v1/session rejects a lagged unverified JWT', async ({
  page,
  server,
}) => {
  const email = 'lagged@example.com'
  await signUpAs(page, email, 'secret123')
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()

  const sessionStatuses: number[] = []
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === '/api/v1/session') {
      sessionStatuses.push(response.status())
    }
  })

  server.firebase.verifyEmail(email)
  server.firebase.lagNextVerifiedToken(email, 1)
  await page.getByRole('button', { name: 'I verified my email', exact: true }).click()

  await expect(page.getByRole('tab', { name: 'Entries' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
  expect(sessionStatuses).toEqual([403, 200])
})

test('Sign out escapes a hung verification check without resurrecting the session', async ({
  page,
  server,
}) => {
  const email = 'hung-check@example.com'
  await signUpAs(page, email, 'secret123')
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()

  // Mark verified so a leaked/stale response would unlock the app if Sign out did not cancel it.
  server.firebase.verifyEmail(email)
  const holdLookup = server.firebase.holdNext('/v1/accounts:lookup')

  await page.getByRole('button', { name: 'I verified my email', exact: true }).click()
  await holdLookup.arrived

  const checkingButton = page.getByRole('button', { name: 'Checking…', exact: true })
  const signOutButton = page.getByRole('button', { name: 'Sign out', exact: true })
  await expect(checkingButton).toBeDisabled()
  await expect(checkingButton).toHaveAttribute('aria-busy', 'true')
  await expect(signOutButton).toBeEnabled()

  await signOutButton.click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()

  holdLookup.release()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('tablist')).toHaveCount(0)
})

test('distinguishes Firebase Authentication outages from JACOB server outages', async ({
  page,
  server,
}) => {
  await page.route('https://identitytoolkit.googleapis.com/**', (route) =>
    route.abort('internetdisconnected'),
  )
  await signInAs(page, server.email, server.password)

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Could not reach Firebase Authentication')
  await expect(alert).not.toContainText('Tailscale')

  await page.unroute('https://identitytoolkit.googleapis.com/**')
  await page.route('**/api/v1/session', (route) => route.abort('internetdisconnected'))
  await signInAs(page, server.email, server.password)

  await expect(alert).toHaveText('Server unreachable. Turn on Tailscale and try again.')
})

test('reports an expired session on Verify your email when the refresh token is revoked', async ({
  page,
  server,
}) => {
  const email = 'revoked@example.com'
  await signUpAs(page, email, 'secret123')
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()

  server.firebase.revokeRefreshToken(email)
  await page.getByRole('button', { name: 'I verified my email', exact: true }).click()

  await expect(page.getByRole('alert')).toHaveText(
    'Your session expired. Sign out and sign in again.',
  )
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})
