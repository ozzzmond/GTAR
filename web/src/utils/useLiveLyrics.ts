import { useContext, useMemo, useState, useSyncExternalStore } from 'react'
import { ExtensionHostContext } from '../extensions/host/ExtensionHostContext'
import { useOptionalGoogleAuth } from './authContext'
import { chartSectionSteps, resolvePositionSection, sectionChordLineIds } from './presentationPosition'
import { matchLiveLyricRanges, projectLyrics, resolveLiveLyricSection } from './liveLyrics'
import type { ActiveSongState, SongLine } from '../types/gtar'

const emptySubscribe = () => () => {}
const emptySnapshot = () => null
const emptyIds: ReadonlySet<number> = new Set()

export function useLiveLyrics(song: ActiveSongState, lines: readonly SongLine[], fullscreen: boolean, suspended: boolean, navigationScope: string) {
  const host = useContext(ExtensionHostContext)
  const auth = useOptionalGoogleAuth()
  const account = JSON.stringify([auth?.bypass ?? false, auth?.session?.user?.sub ?? null, auth?.session?.user?.id ?? null])
  const snapshot = useSyncExternalStore(host?.subscribeFollow ?? emptySubscribe, host?.getFollowSnapshot ?? emptySnapshot, emptySnapshot)
  const projection = useMemo(() => snapshot?.live ? projectLyrics(lines) : [], [lines, snapshot?.live])
  const currentText = snapshot?.live ? snapshot.current?.text ?? '' : ''
  const ranges = useMemo(() => matchLiveLyricRanges(projection, currentText), [projection, currentText])
  const steps = useMemo(() => chartSectionSteps(lines), [lines])
  const position = useMemo(() => snapshot?.live ? resolvePositionSection(snapshot.structure, snapshot.presentation?.uuid, snapshot.presentation?.slideIndex, currentText, steps) : null,
    [snapshot, currentText, steps])
  // "back to X" only returns to X: a repeat step targets the lyrics of the section it points back to.
  const positionLyrics = useMemo(() => {
    if (!position) return { ranges: [] as (readonly number[])[], lineId: null as number | null }
    const lineId = position.repeatOfLineId ?? position.sectionLineId
    const inSection = ranges.filter(range => range.every(anchor => projection.find(line => line.anchorId === anchor)?.sectionId === lineId))
      .sort((a, b) => a[0] - b[0])
    // The same lyric twice in one section: pick the one at the slide's rank, only when both counts agree.
    const { rank, total } = position.occurrence
    return { ranges: total > 1 && inSection.length === total ? [inSection[rank]] : inSection, lineId }
  }, [position, ranges, projection])
  // Verified position on a lyric-free slide (Intro, Turnaround): highlight that section's chord lines.
  const positionChordIds = useMemo(() => {
    if (!position || positionLyrics.lineId === null || currentText.trim()) return new Set<number>() as ReadonlySet<number>
    return sectionChordLineIds(lines, positionLyrics.lineId) as ReadonlySet<number>
  }, [position, positionLyrics, currentText, lines])
  const matches = useMemo(() => new Set(ranges.flat()), [ranges])
  const scope = useMemo(() => ({ songId: song.id, content: song.rawContent, missing: song.isMissing, account, fullscreen, suspended, navigationScope, session: snapshot?.session }), [song.id, song.rawContent, song.isMissing, account, fullscreen, suspended, navigationScope, snapshot?.session])
  const [confirmation, setConfirmation] = useState({ scope, enabled: false })
  // Clear before paint; exiting cannot revive an old confirmation on re-entry.
  if (confirmation.scope !== scope) setConfirmation({ scope, enabled: false })
  const eligible = fullscreen && !suspended && !song.isMissing && !!snapshot?.live && !!snapshot.presentation && !!snapshot.current
  const confirmed = eligible && confirmation.scope === scope && confirmation.enabled
  const canConfirm = eligible && matches.size > 0
  const confirm = () => {
    if (canConfirm && host?.getFollowSnapshot() === snapshot) { setConfirmation({ scope, enabled: true }); return true }
    return false
  }
  const stop = () => setConfirmation({ scope, enabled: false })
  const status = !snapshot?.live ? 'Waiting for fresh presentation and slide data'
    : !snapshot.current?.text.trim() ? 'Blank slide'
    : matches.size === 0 ? 'Slide not matched' : confirmed ? 'Live lyrics on · assisted session' : 'Live lyrics off'
  const scrollRange = confirmed && ranges.length === 1 ? ranges[0] : null
  const slideKey = JSON.stringify([snapshot?.current?.uuid, currentText])
  return { position, positionRanges: positionLyrics.ranges, positionChordIds, positionSectionLineId: positionLyrics.lineId, sectionLineId: resolveLiveLyricSection(projection, ranges), eligible, matchingRanges: ranges, matchedLineIds: matches, scrollRange, slideKey, verificationScope: scope, activeLineIds: confirmed ? matches : emptyIds, snapshot, confirmed, canConfirm, confirm, stop, status }
}
