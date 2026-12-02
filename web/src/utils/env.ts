/**
 * Environment detection helper.
 * Determines if the application is running in a DEV or Preview environment
 * vs Production.
 */
// Optional chaining: Cloudflare Pages Functions bundle this module, where import.meta.env is undefined.
export const isDevEnv: boolean =
  Boolean(import.meta.env?.DEV) ||
  import.meta.env?.VITE_APP_ENV === 'debug' ||
  (typeof window !== 'undefined' &&
    (window.location.hostname.includes('dev.gtar-web.pages.dev') ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1'))

export type DebugLogEnvironmentLabel = 'Dev' | 'Prod' | 'Stable Release' | 'Demo'

/**
 * Resolves the human-readable environment label for debug logs using the same
 * environment identity signals as AboutModal and GTAR1 release exports.
 */
export function resolveDebugLogEnvironmentLabel(options?: {
  isDev?: boolean
  isGtar1Demo?: boolean
  isGtar1Release?: boolean
}): DebugLogEnvironmentLabel {
  const dev = options?.isDev ?? isDevEnv
  if (dev) return 'Dev'
  const demo = options?.isGtar1Demo ?? (import.meta.env?.VITE_GTAR1_DEMO === '1')
  if (demo) return 'Demo'
  const gtar1Release = options?.isGtar1Release ?? (import.meta.env?.VITE_GTAR1_RELEASE === '1')
  if (gtar1Release) return 'Stable Release'
  return 'Prod'
}
