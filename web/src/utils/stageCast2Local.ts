declare const __GTAR_STAGE_CAST2_ENABLED__: boolean | undefined

/**
 * Stage Cast 2.0 Feature Gate:
 * Enabled in authorized DEV and PROD builds and local review environments.
 * Disabled in GTAR1 Demo and when __GTAR_STAGE_CAST2_ENABLED__ is false.
 * Server authorization (active GTAR session or anonymous PIN + per-session credential) is always enforced.
 */
export const stageCast2Enabled = import.meta.env?.VITE_GTAR1_DEMO === '1'
  ? false
  : typeof __GTAR_STAGE_CAST2_ENABLED__ !== 'undefined'
    ? Boolean(__GTAR_STAGE_CAST2_ENABLED__)
    : (Boolean(import.meta.env?.DEV) && import.meta.env?.VITE_CAST2_LOCAL_REVIEW === 'true')

export const cast2LocalEnabled = stageCast2Enabled
export const cast2ReceiverRoute = stageCast2Enabled && typeof window !== 'undefined' && (
  window.location.pathname === '/tv' ||
  window.location.pathname === '/tv/' ||
  window.location.pathname === '/tv/cast2' ||
  window.location.pathname === '/tv/cast2/'
)
