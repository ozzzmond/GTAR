declare const __GTAR_SETLIST_AUTO_FOLLOW_DEV__: boolean
// Approved stable feature (#504/#518/#672): enabled in DEV, preview, and PROD builds (including GTAR1).
export const setlistAutoFollowDev = typeof __GTAR_SETLIST_AUTO_FOLLOW_DEV__ === 'boolean' && __GTAR_SETLIST_AUTO_FOLLOW_DEV__
