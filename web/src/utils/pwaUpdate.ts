// #562: manual update check for the About dialog, and the Stage guard shared with
// the service worker registration in main.tsx.
// This module only asks the worker to update and reloads the page. It never
// clears caches, unregisters the worker or touches stored data.
import { GTAR_APP_VERSION } from '../types/gtar'

const UNVERSIONED = '0.0.0-unversioned'
const WORKER_ACTIVATION_TIMEOUT_MS = 30_000
/** Application-level wait for update detection. It never cancels the native update request. */
export const STARTUP_DETECTION_TIMEOUT_MS = 5_000
const DEFERRED_RELOAD_POLL_MS = 5_000

const reloadPage = () => window.location.reload()

/**
 * True when leaving the page would lose unsaved work. Runs the page's own
 * beforeunload guards (editor, library persistence) against a synthetic event;
 * a guard that calls preventDefault() marks unsaved state.
 */
export function hasUnsavedWork(): boolean {
  const probe = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(probe)
  return probe.defaultPrevented
}

// One native ServiceWorkerRegistration.update() at a time, shared by the startup attempt and the manual check.
let nativeUpdateInFlight: Promise<void> | null = null
function runNativeUpdate(registration: ServiceWorkerRegistration): Promise<void> {
  if (!nativeUpdateInFlight) {
    nativeUpdateInFlight = registration.update().then(() => undefined).finally(() => { nativeUpdateInFlight = null })
  }
  return nativeUpdateInFlight
}

/** True while the user is on Stage; nothing may reload the page then. */
export function isStageActive(): boolean {
  return (
    window.location.pathname.includes('/stage') ||
    window.location.search.includes('view=present') ||
    window.location.hash.includes('present') ||
    Boolean((window as unknown as { __GTAR_STAGE_ACTIVE__?: boolean }).__GTAR_STAGE_ACTIVE__)
  )
}

export type UpdateCheckStatus =
  | 'up-to-date' // release.json matches the running version and the worker found nothing new
  | 'no-new-build' // build without release.json (DEV, preview): the worker found nothing new
  | 'reloading' // update ready, Stage not active: the page reloads
  | 'next-launch' // update ready or still downloading; applies on next launch
  | 'blocked' // release.json redirect or non-JSON reply: sign-in needed
  | 'worker-failed' // the worker update itself threw; release.json is current or not checked
  | 'update-stuck' // release.json shows a newer version but the worker update threw
  | 'offline'
  | 'failed'
  | 'unavailable' // nothing to check against (no worker, no release.json)

export interface UpdateCheckResult {
  status: UpdateCheckStatus
  latestVersion?: string
  /** Error name from a failed worker update (for example TypeError), so it is visible on devices without a console. */
  detail?: string
}

type ReleaseCheck =
  | { state: 'same' | 'different'; version: string }
  | { state: 'blocked' | 'unreachable' | 'none' }

type WorkerCheck = 'none' | 'current' | 'updated' | 'pending' | 'failed'
interface WorkerOutcome { check: WorkerCheck; errorName?: string }

export interface UpdateCheckDeps {
  runningVersion?: string
  fetchImpl?: typeof fetch
  serviceWorker?: Pick<ServiceWorkerContainer, 'getRegistration'> | null
  online?: boolean
  stageActive?: () => boolean
  reload?: () => void
  now?: () => number
  activationTimeoutMs?: number
  warn?: (message: string, error: unknown) => void
}

async function checkRelease(runningVersion: string, fetchImpl: typeof fetch, now: () => number): Promise<ReleaseCheck> {
  if (runningVersion === UNVERSIONED) return { state: 'none' }
  let response: Response
  try {
    // Older workers precache /release.json; the query and no-store keep the reply
    // off every cache. A redirect (sign-in) is reported, never followed.
    response = await fetchImpl(`/release.json?check=${now()}`, { cache: 'no-store', redirect: 'manual' })
  } catch {
    return { state: 'unreachable' }
  }
  if (response.type === 'opaqueredirect' || response.redirected || !response.ok) return { state: 'blocked' }
  let version: unknown
  try {
    version = (JSON.parse(await response.text()) as { version?: unknown } | null)?.version
  } catch {
    return { state: 'blocked' }
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version)) return { state: 'blocked' }
  return { state: version === runningVersion ? 'same' : 'different', version }
}

function waitForActivation(worker: ServiceWorker, timeoutMs: number): Promise<WorkerCheck> {
  if (worker.state === 'activated') return Promise.resolve('updated')
  if (worker.state === 'redundant') return Promise.resolve('failed')
  return new Promise(resolve => {
    const finish = (result: WorkerCheck) => {
      clearTimeout(timer)
      worker.removeEventListener('statechange', onChange)
      resolve(result)
    }
    const onChange = () => {
      if (worker.state === 'activated') finish('updated')
      else if (worker.state === 'redundant') finish('failed')
    }
    const timer = setTimeout(() => finish('pending'), timeoutMs)
    worker.addEventListener('statechange', onChange)
  })
}

async function checkWorker(serviceWorker: UpdateCheckDeps['serviceWorker'], timeoutMs: number, warn: NonNullable<UpdateCheckDeps['warn']>): Promise<WorkerOutcome> {
  if (!serviceWorker) return { check: 'none' }
  try {
    const registration = await serviceWorker.getRegistration()
    if (!registration) return { check: 'none' }
    await runNativeUpdate(registration)
    const incoming = registration.installing ?? registration.waiting
    return { check: incoming ? await waitForActivation(incoming, timeoutMs) : 'current' }
  } catch (error) {
    // The worker script could not be fetched: offline, or a redirect the browser refuses for worker scripts.
    // Keep the real cause: logged here and its name shown in About (iOS Home Screen apps have no console).
    warn('GTAR update check: service worker update failed', error)
    return { check: 'failed', errorName: error instanceof Error && error.name ? error.name : typeof error }
  }
}

export async function checkForUpdates(deps: UpdateCheckDeps = {}): Promise<UpdateCheckResult> {
  const online = deps.online ?? (typeof navigator === 'undefined' || navigator.onLine !== false)
  if (!online) return { status: 'offline' }
  const serviceWorker = deps.serviceWorker !== undefined
    ? deps.serviceWorker
    : (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null)
  const [{ check: worker, errorName }, release] = await Promise.all([
    checkWorker(serviceWorker, deps.activationTimeoutMs ?? WORKER_ACTIVATION_TIMEOUT_MS, deps.warn ?? ((message, error) => console.warn(message, error))),
    checkRelease(deps.runningVersion ?? GTAR_APP_VERSION, deps.fetchImpl ?? ((input, init) => fetch(input, init)), deps.now ?? Date.now),
  ])
  const result = (status: UpdateCheckStatus, withDetail = false): UpdateCheckResult =>
    ({ status, ...('version' in release ? { latestVersion: release.version } : {}), ...(withDetail && errorName ? { detail: errorName } : {}) })

  if (release.state === 'blocked') return result('blocked')
  if (release.state === 'unreachable') return result(worker === 'failed' ? 'offline' : 'failed')
  if (worker === 'failed') return result(release.state === 'different' ? 'update-stuck' : 'worker-failed', true)
  if (worker === 'pending') return result('next-launch')
  if (worker === 'updated' || release.state === 'different') {
    if ((deps.stageActive ?? isStageActive)()) return result('next-launch')
    ;(deps.reload ?? reloadPage)()
    return result('reloading')
  }
  if (release.state === 'same') return result('up-to-date')
  return result(worker === 'current' ? 'no-new-build' : 'unavailable')
}

export function describeUpdateCheck(result: UpdateCheckResult): string {
  const version = result.latestVersion ? ` v${result.latestVersion}` : ''
  const why = result.detail ? ` (${result.detail})` : ''
  switch (result.status) {
    case 'up-to-date': return 'Up to date.'
    case 'no-new-build': return 'No new build found.'
    case 'reloading': return `Updating${version ? ` to${version}` : ''}…`
    case 'next-launch': return `Update${version} applies on next launch.`
    case 'blocked': return 'Update check blocked. Sign-in needed.'
    case 'worker-failed': return `Update worker could not run${why}. Close and reopen GTAR, then try again.`
    case 'update-stuck': return `Update${version} found but could not be installed${why}. Close and reopen GTAR. If it repeats, back up, remove GTAR from the Home Screen and add it again.`
    case 'offline': return 'Offline. Try again when connected.'
    case 'failed': return 'Update check failed. Try again.'
    case 'unavailable': return 'Update check is not available here.'
  }
}

export type StartupUpdateStatus = 'skipped' | 'offline' | 'current' | 'timeout' | 'failed' | 'deferred' | 'reloading' | 'next-launch'

export interface StartupUpdateDeps {
  registration: Pick<ServiceWorkerRegistration, 'update' | 'installing' | 'waiting'> & Partial<Pick<ServiceWorkerRegistration, 'active'>>
  online?: boolean
  detectionTimeoutMs?: number
  activationTimeoutMs?: number
  pollMs?: number
  /** Stage active or unsaved work: reload waits. */
  isUnsafe?: () => boolean
  reload?: () => void
  /** True when this launch was itself started by an automatic update reload (loop guard). */
  reloadedByUpdate?: () => boolean
  markReload?: () => void
  warn?: (message: string, error?: unknown) => void
}

let startupAttempted = false

/** Test hook: lets one test process run several fresh launches. */
export function resetStartupUpdateForTests(): void {
  startupAttempted = false
  nativeUpdateInFlight = null
}

/**
 * One application-initiated update attempt per page launch. Never retries; offline consumes the attempt.
 * A detection timeout only stops waiting: the native update may finish later and its result is ignored.
 * Never awaited by startup. Reloads at most once, and only when installed and safe.
 */
export async function runStartupAutoUpdate(deps: StartupUpdateDeps): Promise<StartupUpdateStatus> {
  if (startupAttempted) return 'skipped'
  startupAttempted = true
  const warn = deps.warn ?? ((message, error) => console.warn(message, error))
  const online = deps.online ?? (typeof navigator === 'undefined' || navigator.onLine !== false)
  if (!online) return 'offline'
  if (deps.reloadedByUpdate?.()) return 'skipped'

  // Snapshot before the update: with skipWaiting + clientsClaim a worker can install and activate
  // while update() is pending, leaving installing/waiting empty afterwards (#674).
  const before = { active: deps.registration.active ?? null, incoming: deps.registration.installing ?? deps.registration.waiting ?? null }
  const update = runNativeUpdate(deps.registration as ServiceWorkerRegistration)
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const detected = await Promise.race([
    update.then(() => 'done' as const),
    new Promise<'timeout'>(resolve => { timer = setTimeout(() => { expired = true; resolve('timeout') }, deps.detectionTimeoutMs ?? STARTUP_DETECTION_TIMEOUT_MS) }),
  ]).catch((error: unknown) => {
    warn('GTAR startup update: check failed', error)
    return 'failed' as const
  })
  clearTimeout(timer)
  if (detected === 'timeout') { void update.catch(() => undefined); return 'timeout' }
  if (detected === 'failed' || expired) return 'failed'

  const active = deps.registration.active ?? null
  const incoming = deps.registration.installing ?? deps.registration.waiting ?? before.incoming ?? (active && active !== before.active ? active : null)
  if (!incoming) return 'current'
  const outcome = await waitForActivation(incoming, deps.activationTimeoutMs ?? WORKER_ACTIVATION_TIMEOUT_MS)
  if (outcome === 'failed') { warn('GTAR startup update: install failed, keeping current build'); return 'failed' }
  if (outcome === 'pending') return 'next-launch'

  const isUnsafe = deps.isUnsafe ?? (() => isStageActive() || hasUnsavedWork())
  const doReload = () => { deps.markReload?.(); (deps.reload ?? reloadPage)() }
  if (!isUnsafe()) { doReload(); return 'reloading' }
  // Deferred: local state polling only, never another update request.
  const poll = setInterval(() => {
    if (isUnsafe()) return
    clearInterval(poll)
    doReload()
  }, deps.pollMs ?? DEFERRED_RELOAD_POLL_MS)
  return 'deferred'
}
