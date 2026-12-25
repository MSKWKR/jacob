import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import type { Entry, ItemMapping, Summary } from '../src/lib/types'
import { APP_DIR, FAKE_JEV_PORT } from './env'

const SERVER_DIR = fileURLToPath(new URL('../../server', import.meta.url))

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as { port: number }
  await new Promise((resolve) => probe.close(resolve))
  return port
}

/** The real API server with its own database and port, so a test can stop, restart or wipe it. */
export class ApiServer {
  readonly token = randomBytes(32).toString('hex')
  readonly otherToken = randomBytes(32).toString('hex')
  private child: ChildProcess | null = null
  private log = ''

  private constructor(
    private readonly dir: string,
    private readonly port: number,
  ) {}

  static async create(): Promise<ApiServer> {
    const dir = await mkdtemp(join(tmpdir(), 'jacob-e2e-'))
    return new ApiServer(dir, await freePort())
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
          JACOB_LEDGERS: JSON.stringify({ personal: [this.token], other: [this.otherToken] }),
          JACOB_APP_DIR: APP_DIR,
          JACOB_LEDGER_DIR: join(this.dir, 'ledgers'),
          JACOB_OPENROUTER_API_KEY: 'fake-key',
          JACOB_DECISIONS_URL: `http://127.0.0.1:${FAKE_JEV_PORT}/api/v1/decisions`,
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
      await rm(join(this.dir, 'ledgers', `personal.db${suffix}`), { force: true })
    }
    await this.start()
  }

  async destroy(): Promise<void> {
    await this.stop()
    await rm(this.dir, { recursive: true, force: true })
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'X-Jacob-Ledger': 'personal', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    return (await response.json()) as T
  }

  /** Everything the server holds, tombstones included. */
  async rows(): Promise<{ entries: Entry[]; item_mappings: ItemMapping[] }> {
    const { changes } = await this.request<{
      changes: { entries: Entry[]; item_mappings: ItemMapping[] }
    }>('/api/v1/sync', {
      since: null,
      server_id: null,
      changes: { entries: [], item_mappings: [] },
    })
    return changes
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
