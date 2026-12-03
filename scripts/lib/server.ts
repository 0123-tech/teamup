/**
 * The local server the browser and crowd checks run against.
 *
 * With OWN_SERVER=1 a check starts its own `vercel dev` on :3100 (never 3000,
 * so it can't collide with your own `npm run dev:api`) and can restart it
 * between rounds. That matters because vercel dev leaks: under sustained load
 * it starts a worker process per function without reaping the old ones. One
 * long run left 516 of them holding ~58 GB and froze the Mac.
 *
 * Without OWN_SERVER it uses whatever is on :3000 and only reports the leak.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'

export const OWN_SERVER = !!process.env.OWN_SERVER
const OWN_PORT = 3100
export const BASE = (process.env.BASE ?? `http://127.0.0.1:${OWN_SERVER ? OWN_PORT : 3000}`).replace(
  /\/$/,
  '',
)
export const SERVER_LOG = 'test-results/dev-server.log'
export const MAX_WORKERS = Number(process.env.MAX_DEV_WORKERS ?? 40)

/**
 * Leaked vercel dev workers: our own server's when we run one, otherwise
 * machine-wide. It used to be machine-wide always, so a long-running
 * `npm run dev:api` with 200 leaked workers kept the count over the limit
 * however often we restarted ours: the monkey restarted every round and
 * walked nothing for 50 minutes. A restart can only reap its own workers.
 */
export function devWorkers(): number {
  const own = server?.pid
  try {
    const args = own ? ['-g', String(own), '-f', '@vercel/node/dist/dev-server.mjs'] : ['-f', '@vercel/node/dist/dev-server.mjs']
    return execFileSync('pgrep', args, { encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean).length
  } catch {
    return 0 // pgrep exits 1 when nothing matches
  }
}

export type Health = { host?: string; database?: string } | null
export const getHealth = (): Promise<Health> =>
  fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5_000) })
    .then((r) => r.json() as Promise<Health>)
    .catch(() => null)

let server: ChildProcess | null = null
let interrupted = false

export async function startServer(): Promise<void> {
  // Ctrl+C can land mid-round; a restart after that would orphan a server
  if (!OWN_SERVER || interrupted) return
  // its own process group, so stopping it takes every worker it spawned too
  // the server's own output, appended: a 500 in a check is only debuggable
  // with the stack trace the API printed, which used to go nowhere
  mkdirSync('test-results', { recursive: true })
  const log = openSync(SERVER_LOG, 'a')
  server = spawn('npx', ['vercel', 'dev', '--listen', `127.0.0.1:${OWN_PORT}`], {
    detached: true,
    stdio: ['ignore', log, log],
  })
  for (let i = 0; i < 90; i++) {
    if (await getHealth()) return
    await new Promise((r) => setTimeout(r, 2_000))
  }
  throw new Error(`vercel dev did not come up on :${OWN_PORT} within 3 minutes`)
}

export async function stopServer(): Promise<void> {
  const pid = server?.pid
  server = null
  if (!pid) return
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig)
    } catch {
      /* already gone */
    }
  }
  signal('SIGTERM')
  for (let i = 0; i < 20 && (await getHealth()); i++) await new Promise((r) => setTimeout(r, 500))
  signal('SIGKILL')
}

export async function restartServer(): Promise<void> {
  if (!OWN_SERVER) return
  await stopServer()
  await startServer()
}

/**
 * Bring the server up (if it's ours) and check it reads the same database
 * this script writes to: the seeded sign-in codes only work if it does, and
 * vercel dev ignores .env.local, so the two can silently differ.
 */
export async function bootServer(dbUrl: string, name: string): Promise<string> {
  if (OWN_SERVER) {
    // two runs would share the port and restart each other's server
    if (await getHealth()) {
      console.error(`something is already serving :${OWN_PORT}, probably another check. Stop it first.`)
      process.exit(1)
    }
    console.log(`starting vercel dev on :${OWN_PORT}…`)
    await startServer()
  }
  const health = await getHealth()
  const bare = (h = '') => h.replace('-pooler', '')
  if (!health?.host || bare(health.host) !== bare(new URL(dbUrl).host)) {
    console.error(`server is on ${health?.host ?? 'nothing'}, this script on ${new URL(dbUrl).host}`)
    if (!OWN_SERVER) console.error('Start one with `npm run dev:api`, or pass OWN_SERVER=1.')
    await stopServer()
    process.exit(1)
  }
  console.log(`${name}: ${BASE} on ${health.host}`)
  return health.host
}

/** stop our server on Ctrl+C, then run the caller's cleanup */
export function onInterrupt(cleanup: () => Promise<void>): void {
  process.on('SIGINT', async () => {
    interrupted = true
    await stopServer()
    await cleanup()
    process.exit(130)
  })
}

/**
 * For checks written against one BASE (api, ui, setup): with OWN_SERVER=1,
 * start our server, run this same script again as a child pointed at it,
 * stop the server, and exit with the child's code. Call it before the script
 * reads BASE. Those three never honoured OWN_SERVER, so they quietly ran
 * against whatever was on :3000, and crashed when nothing was.
 */
export async function selfHost(): Promise<void> {
  if (!OWN_SERVER || process.env.BASE) return
  if (await getHealth()) {
    console.error(`something is already serving :${OWN_PORT}, probably another check. Stop it first.`)
    process.exit(1)
  }
  console.log(`starting vercel dev on :${OWN_PORT}…`)
  await startServer()
  // Ctrl+C reaches the child too; wait for it to clean up, then stop ours
  process.on('SIGINT', () => {})
  const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, BASE, OWN_SERVER: '' },
  })
  const code = await new Promise<number>((done) => child.on('exit', (c) => done(c ?? 1)))
  await stopServer()
  process.exit(code)
}
