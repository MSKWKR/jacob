import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import type { Entry, ItemMapping, Summary } from '../src/lib/types'
import { APP_DIR, FAKE_JEV_PORT } from './env'
import { FakeFirebase, ledgerIdForUid } from './firebase'

const SERVER_DIR = fileURLToPath(new URL('../../server', import.meta.url))

interface SyncPage {
  cursor: number
  server_id: string
  has_more: boolean
  changes: { entries: Entry[]; item_mappings: ItemMapping[] }
}

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as { port: number }
  await new Promise((resolve) => probe.close(resolve))
  return port
}

/** The real API server with its own database, port, and local FakeFirebase. */
export class ApiServer {
  readonly email = 'alice@example.com'
  readonly password = 'password123'
  readonly otherEmail = 'bob@example.com'
  readonly otherPassword = 'password456'
  readonly ledger: string
  readonly otherLedger: string
  private readonly primaryUser
  private child: ChildProcess | null = null
  private log = ''

  private constructor(
    private readonly dir: string,
    private readonly port: number,
    readonly firebase: FakeFirebase,
  ) {
    this.primaryUser = firebase.createUser(this.email, this.password, { emailVerified: true })
    const otherUser = firebase.createUser(this.otherEmail, this.otherPassword, {
      emailVerified: true,
    })
    this.ledger = ledgerIdForUid(this.primaryUser.uid)
    this.otherLedger = ledgerIdForUid(otherUser.uid)
  }

  static async create(): Promise<ApiServer> {
    const dir = await mkdtemp(join(tmpdir(), 'jacob-e2e-'))
    const firebase = await FakeFirebase.start()
    return new ApiServer(dir, await freePort(), firebase)
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  async start(): Promise<void> {
    const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('JACOB_'))
    const child = spawn(
      'uv',
      [
        ...['run', '--frozen', 'uvicorn', '--factory', 'jacob.main:create_app'],
        ...['--host', '127.0.0.1', '--port', String(this.port)],
      ],
      {
        cwd: SERVER_DIR,
        // Its own process group, so stopping it also stops the Python process under uv.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...Object.fromEntries(inherited),
          NO_PROXY: '127.0.0.1,localhost',
          JACOB_FIREBASE_PROJECT_ID: this.firebase.projectId,
          JACOB_FIREBASE_API_KEY: this.firebase.apiKey,
          JACOB_FIREBASE_JWKS_URL: this.firebase.jwksUrl,
          JACOB_ALLOW_CUSTOM_ENDPOINTS: 'true',
          JACOB_APP_DIR: APP_DIR,
          JACOB_LEDGER_DIR: join(this.dir, 'ledgers'),
          JACOB_OPENROUTER_API_KEY: 'fake-key',
          JACOB_DECISIONS_URL: `http://127.0.0.1:${FAKE_JEV_PORT}/api/v1/decisions`,
          JACOB_CHAT_COMPLETIONS_URL: `http://127.0.0.1:${FAKE_JEV_PORT}/api/v1/chat/completions`,
        },
      },
    )
    this.child = child
    this.log = ''
    const keep = (chunk: Buffer) => (this.log += chunk)
    child.stdout!.on('data', keep)
    child.stderr!.on('data', keep)
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null) throw new Error(`The server exited:\n${this.log}`)
          return fetch(`${this.url}/health`).then(
            (response) => response.status,
            () => 0,
          )
        },
        { timeout: 60_000, intervals: [100] },
      )
      .toBe(200)
  }

  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.child = null
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise((resolve) => child.once('close', resolve))
      process.kill(-child.pid!, 'SIGTERM')
      await closed
    }
  }

  /** Comes back on the same address with an empty database, as after a lost data directory. */
  async replaceDatabase(): Promise<void> {
    await this.stop()
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(join(this.dir, 'ledgers', `${this.ledger}.db${suffix}`), { force: true })
    }
    await this.start()
  }

  async destroy(): Promise<void> {
    await this.stop()
    await this.firebase.stop()
    await rm(this.dir, { recursive: true, force: true })
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const token = this.firebase.mintIdToken(this.primaryUser)
    const response = await fetch(`${this.url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Jacob-Ledger': this.ledger,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    return (await response.json()) as T
  }

  /** Everything the server holds, tombstones included. */
  async rows(): Promise<{ entries: Entry[]; item_mappings: ItemMapping[] }> {
    const entries: Entry[] = []
    const item_mappings: ItemMapping[] = []
    let since: number | null = null
    let server_id: string | null = null
    for (;;) {
      const page: SyncPage = await this.request('/api/v1/sync', {
        since,
        server_id,
        changes: { entries: [], item_mappings: [] },
      })
      entries.push(...page.changes.entries)
      item_mappings.push(...page.changes.item_mappings)
      if (!page.has_more) return { entries, item_mappings }
      since = page.cursor
      server_id = page.server_id
    }
  }

  /** The server's entries in a stable order, reduced to the fields asked for. */
  async entries<K extends keyof Entry>(...fields: K[]): Promise<Pick<Entry, K>[]> {
    const { entries } = await this.rows()
    return entries
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((entry) => Object.fromEntries(fields.map((f) => [f, entry[f]])) as Pick<Entry, K>)
  }

  summary(month: string): Promise<Summary> {
    return this.request(`/api/v1/summary?month=${month}`)
  }
}
