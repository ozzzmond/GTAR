export type { FollowSnapshot } from '../contract'
import { CONTRACT_VERSION } from '../contract'
import type { ExtensionContext, FollowObservation, PresentationCheckData, FollowSnapshot, ExtensionPanel, ExtensionSettings, ExtensionState, HostEnv, RegistryEntry } from '../contract'
import { extensionStorageKey, normalizeSettings, readExtension, validSetting } from './settings'
import type { ExtensionStorage } from './settings'
import { activateBandSyncController } from './bandSyncController'
import type { StagePublication } from './bandSyncController'
import type { ReceiverSnapshot } from '../../utils/stageCast2Protocol'
import { validateReceiverSnapshot } from '../../utils/stageCast2Protocol'
import type { BandSyncFollower } from '../../utils/bandSyncSync'
import type { StageSyncPosition } from '../contract'
import { BandSyncPublicationGate } from '../../utils/bandSyncPublication'
import { consumeBandSyncHash } from '../../utils/bandSyncQr'

export interface ExtensionSnapshot { state: ExtensionState; message?: string; settings: ExtensionSettings; panel?: ExtensionPanel }
interface Runtime {
  entry: RegistryEntry
  snapshot: ExtensionSnapshot
  generation: number
  controller?: AbortController
  dispose?: () => void
  listeners: Set<() => void>
}
function validCheckData(value: PresentationCheckData): boolean {
  let slides = 0
  return typeof value.presentationUuid === 'string' && typeof value.title === 'string' && Array.isArray(value.groups) && value.groups.length <= 200 &&
    value.groups.every((group: PresentationCheckData['groups'][number]) => typeof group?.name === 'string' && group.name.length <= 200 && Array.isArray(group.slides) &&
      group.slides.every((slide: PresentationCheckData['groups'][number]['slides'][number]) => typeof slide?.text === 'string' && slide.text.length <= 4000 && typeof slide.enabled === 'boolean' && ++slides <= 1000))
}
function validStructure(value: NonNullable<FollowObservation['structure']>): boolean {
  let slides = 0
  return typeof value.presentationUuid === 'string' && Array.isArray(value.groups) && value.groups.length > 0 && value.groups.length <= 200 &&
    value.groups.every((group: { name: string; slides: readonly string[] }) => typeof group?.name === 'string' && group.name.length <= 200 && Array.isArray(group.slides) &&
      group.slides.every((text: string) => typeof text === 'string' && text.length <= 4000 && ++slides <= 1000))
}
export class ExtensionHost {
  private bandListeners = new Set<() => void>()
  private bandRemoteListeners = new Set<() => void>()
  private bandStage: StagePublication | null = null
  private bandRemote: BandSyncFollower | null = null
  private bandRevision = 0
  private bandLeader = false
  private bandJoin: ((code: string) => void) | null = null
  private bandJoinCode: string | null = null
  private bandGate = new BandSyncPublicationGate()
  private bandPosition: StageSyncPosition = { lineIndex: 0, scrollFraction: 0, autoscroll: { on: false, speed: 10 }, setlist: { id: null, index: 0, count: 0 } }
  isBandSyncLeader = () => this.bandLeader
  private setBandLeader(leader: boolean) {
    if (this.bandLeader === leader) return
    this.bandLeader = leader
    if (!leader) this.bandGate.clear()
    for (const listener of this.listeners) listener()
  }
  private emitBandStage() {
    if (!this.isBandSyncActive() || !this.bandLeader) return
    this.bandGate.publish(() => { if (this.isBandSyncActive() && this.bandLeader) for (const listener of this.bandListeners) listener() })
  }
  publishBandPosition(position: StageSyncPosition) {
    if (!this.isBandSyncActive() || !this.bandLeader) return
    const { lineIndex, scrollFraction, autoscroll, setlist, activeLineIds } = position
    if (!Number.isSafeInteger(lineIndex) || lineIndex < 0 || lineIndex > 2047 || !Number.isFinite(scrollFraction) ||
      scrollFraction < 0 || scrollFraction > 1 || typeof autoscroll.on !== 'boolean' || !Number.isFinite(autoscroll.speed) ||
      !Number.isSafeInteger(setlist.index) || !Number.isSafeInteger(setlist.count) || setlist.index < 0 || setlist.count < 0 ||
      setlist.index >= Math.max(1, setlist.count) || (setlist.id === null) !== (setlist.count === 0) || (setlist.id !== null && (typeof setlist.id !== 'string' || !setlist.id || setlist.id.length > 128))) return
    const normalizedIds = Array.isArray(activeLineIds) && activeLineIds.length > 0
      ? Object.freeze([...new Set(activeLineIds.filter(id => Number.isSafeInteger(id) && id >= 0 && id <= 2047))].slice(0, 256).sort((a, b) => a - b))
      : undefined
    const sameIds = (this.bandPosition.activeLineIds?.length ?? 0) === (normalizedIds?.length ?? 0) &&
      (this.bandPosition.activeLineIds ?? []).every((id, i) => id === normalizedIds?.[i])
    const nextSpeed = Math.min(150, Math.max(10, autoscroll.speed))
    if (this.bandStage &&
      this.bandPosition.lineIndex === lineIndex &&
      this.bandPosition.scrollFraction === scrollFraction &&
      this.bandPosition.autoscroll.on === autoscroll.on &&
      this.bandPosition.autoscroll.speed === nextSpeed &&
      this.bandPosition.setlist.id === setlist.id &&
      this.bandPosition.setlist.index === setlist.index &&
      this.bandPosition.setlist.count === setlist.count &&
      sameIds) return
    this.bandPosition = Object.freeze({ lineIndex, scrollFraction, autoscroll: Object.freeze({ on: autoscroll.on, speed: nextSpeed }),
      setlist: Object.freeze({ id: setlist.id, index: setlist.index, count: setlist.count }),
      ...(normalizedIds?.length ? { activeLineIds: normalizedIds } : {}) })
    if (this.bandStage) {
      const restEvent = { ...this.bandStage.event }
      delete (restEvent as { activeLineIds?: readonly number[] }).activeLineIds
      this.bandStage = { ...this.bandStage, event: Object.freeze({ ...restEvent, ...this.bandPosition }) }
    }
    this.emitBandStage()
  }
  isBandSyncActive = () => ['active', 'offline'].includes(this.getSnapshot('band-sync').state)
  getBandRemote = () => this.bandRemote
  subscribeBandRemote = (listener: () => void) => { this.bandRemoteListeners.add(listener); return () => { this.bandRemoteListeners.delete(listener) } }
  private applyBandRemote(view: BandSyncFollower | null) {
    this.bandRemote = view
    for (const listener of this.bandRemoteListeners) listener()
  }
  async publishBandStage(content: ReceiverSnapshot) {
    if (!this.isBandSyncActive() || this.bandRemote) return
    const revision = ++this.bandRevision, checked = validateReceiverSnapshot(content)
    if (!checked.ok) return
    const snapshot = checked.value
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(snapshot)))
    if (revision !== this.bandRevision || !this.isBandSyncActive()) return
    const contentHash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
    this.bandStage = { event: Object.freeze({ ...this.bandPosition, songId: snapshot.songId, contentHash, displayTitle: snapshot.displayTitle,
      transposeOffset: snapshot.transpose.offset, effectiveKey: snapshot.transpose.effectiveKey, chordsVisible: snapshot.chordsVisible }), content: snapshot }
    this.emitBandStage()
  }
  private runtimes = new Map<string, Runtime>()
  private listeners = new Set<() => void>()
  private followListeners = new Set<() => void>()
  private followSnapshot: FollowSnapshot | null = null
  private followSession = 0
  private followConnection = 0
  private identityRevision = 0
  private sourceIdentityRevision: number | undefined
  private currentSlideRead: ((signal: AbortSignal) => Promise<void>) | undefined
  requestCurrentSlideRead = (signal: AbortSignal) => this.currentSlideRead?.(signal) ?? Promise.resolve()
  private presentationCheck: ((signal: AbortSignal) => Promise<PresentationCheckData | null>) | undefined
  requestPresentationCheck = (signal: AbortSignal): Promise<PresentationCheckData | null> => this.presentationCheck?.(signal) ?? Promise.resolve(null)
  private followRefresh: (() => void) | undefined
  requestFollowRefresh = () => { this.followRefresh?.() }
  getFollowSnapshot = () => this.followSnapshot
  subscribeFollow = (listener: () => void) => {
    this.followListeners.add(listener)
    return () => { this.followListeners.delete(listener) }
  }
  private publishFollow(value: FollowObservation | null) {
    const previous = this.followSnapshot
    if (!value?.live || !previous?.live) this.followConnection++
    if (value?.identityRevision !== this.sourceIdentityRevision || value?.presentation?.uuid !== previous?.presentation?.uuid || value?.presentation?.title !== previous?.presentation?.title) this.identityRevision++
    this.sourceIdentityRevision = value?.identityRevision
    if (!value?.live || !previous?.live || value.presentation?.uuid !== previous.presentation?.uuid) this.followSession++
    this.followSnapshot = value ? Object.freeze({
      ...(typeof value.currentReadSequence === 'number' && Number.isSafeInteger(value.currentReadSequence) && value.currentReadSequence > 0 ? { currentReadSequence: value.currentReadSequence } : {}),
      ...(typeof value.currentReadIdentityRevision === 'number' && value.currentReadIdentityRevision === value.identityRevision ? { currentReadIdentityRevision: this.identityRevision } : {}),
      session: this.followSession, connection: this.followConnection, identityRevision: this.identityRevision, live: value.live,
      presentation: value.presentation ? Object.freeze({ uuid: value.presentation.uuid, title: value.presentation.title, slideIndex: value.presentation.slideIndex }) : null,
      current: value.current ? Object.freeze({ uuid: value.current.uuid, text: value.current.text }) : null,
      ...(value.structure && validStructure(value.structure) ? { structure: Object.freeze({
        presentationUuid: value.structure.presentationUuid,
        groups: Object.freeze(value.structure.groups.map(group => Object.freeze({ name: group.name, slides: Object.freeze([...group.slides]) }))),
      }) } : {}),
    }) : null
    for (const listener of this.followListeners) listener()
  }
  readonly entries: readonly RegistryEntry[]
  private storage: ExtensionStorage
  private env: HostEnv
  private logSink: (message: string) => void
  constructor(entries: readonly RegistryEntry[], storage: ExtensionStorage,
    env: HostEnv = { capabilities: [] }, logSink: (message: string) => void = () => {}) {
    this.entries = entries
    this.storage = storage
    this.env = env
    this.logSink = logSink
    for (const entry of entries) {
      this.runtimes.set(entry.manifest.id, { entry, generation: 0, listeners: new Set(),
        snapshot: { state: 'disabled', settings: normalizeSettings(entry.manifest, null) } })
    }
  }
  getSnapshot(id: string): ExtensionSnapshot {
    return this.runtimes.get(id)?.snapshot ?? { state: 'absent', settings: Object.freeze({}) }
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private update(runtime: Runtime, state: ExtensionState, message?: string) {
    runtime.snapshot = { ...runtime.snapshot, state, message }
    for (const listener of this.listeners) listener()
  }
  // Explicit boot seam; construction and disabled boot never write or load a module.
  async start() {
    await Promise.all(this.entries.map(async entry => {
      const runtime = this.runtimes.get(entry.manifest.id)!
      const saved = readExtension(entry.manifest, this.storage)
      const joinCode = entry.manifest.id === 'band-sync' && typeof window !== 'undefined'
        ? consumeBandSyncHash(window.location, window.history, saved.enabled) : null
      if (joinCode) this.bandJoinCode = joinCode
      runtime.snapshot = { ...runtime.snapshot, settings: saved.settings }
      if (saved.enabled) await this.enable(entry.manifest.id)
      else this.update(runtime, 'disabled')
      if (entry.manifest.id === 'band-sync' && this.isBandSyncActive() && this.bandJoinCode && this.bandJoin) {
        const code = this.bandJoinCode; this.bandJoinCode = null; this.bandJoin(code)
      }
    }))
  }
  private persist(runtime: Runtime, enabled: boolean): boolean {
    try {
      const key = extensionStorageKey(runtime.entry.manifest.id)
      let existing: Record<string, unknown> = {}
      try {
        const raw = this.storage.getItem(key)
        if (raw) existing = JSON.parse(raw)
      } catch { /* ignore */ }
      this.storage.setItem(key, JSON.stringify({ ...existing, enabled, settings: runtime.snapshot.settings }))
      return true
    } catch { return false }
  }
  private stop(runtime: Runtime) {
    runtime.generation++
    if (runtime.entry.manifest.id === 'band-sync') { this.bandRevision++; this.bandStage = null; this.bandJoin = null; this.setBandLeader(false); this.bandGate.clear(); this.applyBandRemote(null) }
    if (runtime.entry.manifest.id === 'propresenter-follower') { this.followRefresh = undefined; this.currentSlideRead = undefined; this.presentationCheck = undefined; this.publishFollow(null) }
    runtime.controller?.abort()
    runtime.controller = undefined
    const dispose = runtime.dispose
    runtime.dispose = undefined
    try { dispose?.() } catch { /* Isolation: disposal cannot escape into core. */ }
    runtime.listeners.clear()
    runtime.snapshot = { ...runtime.snapshot, panel: undefined }
  }
  disable(id: string) {
    if (id === 'band-sync') this.bandJoinCode = null
    const runtime = this.runtimes.get(id)
    if (!runtime) return
    this.stop(runtime)
    this.persist(runtime, false)
    this.update(runtime, 'disabled')
  }
  async enable(id: string) {
    const runtime = this.runtimes.get(id)
    if (!runtime || ['starting', 'active', 'offline'].includes(runtime.snapshot.state)) return
    const { entry } = runtime
    const saved = readExtension(entry.manifest, this.storage)
    const activeHost = runtime.snapshot.settings.host
    runtime.snapshot = {
      ...runtime.snapshot,
      settings: (activeHost && entry.manifest.id === 'propresenter-follower')
        ? runtime.snapshot.settings
        : saved.settings
    }
    let generation = runtime.generation
    try {
      if (!saved.writable) { this.update(runtime, 'disabled', 'Device storage is unavailable'); return }
      if (!entry.load) { this.update(runtime, 'unavailable', 'Not yet available'); return }
      if (entry.manifest.contractVersion !== CONTRACT_VERSION || entry.manifest.capabilities.some(cap =>
        (cap.startsWith('events:') && !(entry.manifest.id === 'band-sync' && ['events:song', 'events:transpose', 'events:section', 'events:setlist'].includes(cap))) || !this.env.capabilities.includes(cap))) {
        this.update(runtime, 'unavailable', 'Not available on this device/browser'); return
      }
      const availability = entry.checkAvailability(this.env)
      if (!availability.available) { this.update(runtime, 'unavailable', availability.reason); return }
      // Probe persistence before any implementation code can run.
      if (!this.persist(runtime, true)) { this.update(runtime, 'disabled', 'Device storage is unavailable'); return }
      generation = ++runtime.generation
      const controller = new AbortController()
      runtime.controller = controller
      this.update(runtime, 'starting')
      const module = await entry.load()
      if (generation !== runtime.generation) return
      if (JSON.stringify(module.manifest) !== JSON.stringify(entry.manifest)) throw new Error('Manifest mismatch')
      const check = module.checkAvailability(this.env)
      if (!check.available) {
        this.stop(runtime); this.persist(runtime, false); this.update(runtime, 'unavailable', check.reason); return
      }
      const current = () => generation === runtime.generation && !controller.signal.aborted
      const ctx: ExtensionContext = {
        ...(entry.manifest.id === 'band-sync' ? { startBandSync: () => current() ? activateBandSyncController({
          setLeader: leader => { if (current()) this.setBandLeader(leader) },
          setJoin: handler => { if (current()) this.bandJoin = handler },
          read: () => this.bandStage,
          subscribe: listener => { this.bandListeners.add(listener); return () => { this.bandListeners.delete(listener) } },
          applyRemote: view => { if (current()) this.applyBandRemote(view) },
          panel: panel => { if (current()) { runtime.snapshot = { ...runtime.snapshot, panel }; for (const listener of this.listeners) listener() } },
        }) : () => {} } : {}),
        signal: controller.signal,
        settings: {
          read: () => runtime.snapshot.settings,
          subscribe: listener => {
            if (!current()) return () => {}
            runtime.listeners.add(listener)
            return () => { runtime.listeners.delete(listener) }
          },
        },
        reportStatus: (state, message) => {
          if (!current()) return
          if (state === 'error') { this.stop(runtime); this.persist(runtime, false) }
          this.update(runtime, state, this.redact(runtime, message))
        },
        log: message => { if (current()) this.logSink(this.redact(runtime, message) ?? '') },
        ...(entry.manifest.id === 'propresenter-follower' ? {
          setCurrentSlideRead: (read: (signal: AbortSignal) => Promise<void>) => { if (current()) this.currentSlideRead = signal => current() && !signal.aborted ? read(signal) : Promise.resolve() },
          setPresentationCheck: (read: (signal: AbortSignal) => Promise<PresentationCheckData | null>) => {
            if (current()) this.presentationCheck = async signal => {
              const data = current() && !signal.aborted ? await read(signal) : null
              return data && validCheckData(data) && current() && !signal.aborted ? data : null
            }
          },
          setFollowRefresh: (refresh: () => void) => { if (current()) this.followRefresh = () => { if (current()) refresh() } },
          publishFollowSnapshot: (snapshot: FollowObservation) => {
            if (current()) this.publishFollow(snapshot)
          },
          recordSuccessfulConnection: (host: string) => {
            if (current()) this.recordSuccessfulConnection(entry.manifest.id, host)
          },
        } : {}),
        setPanel: panel => {
          if (!current() || !entry.manifest.capabilities.includes('ui:panel')) return
          runtime.snapshot = { ...runtime.snapshot, panel }
          for (const listener of this.listeners) listener()
        },
      }
      const dispose = module.activate(ctx)
      if (!current()) { if (typeof dispose === 'function') dispose(); return }
      if (typeof dispose !== 'function') throw new Error('Extension must return a disposer')
      runtime.dispose = dispose
      if (runtime.snapshot.state === 'starting') this.update(runtime, 'active')
    } catch {
      if (generation !== runtime.generation) return
      this.stop(runtime)
      this.persist(runtime, false)
      this.update(runtime, 'error', 'Extension stopped; retry or disable')
    }
  }
  private redact(runtime: Runtime, message?: string) {
    if (!message) return message
    let result = message
    for (const field of runtime.entry.manifest.settings) {
      const value = runtime.snapshot.settings[field.key]
      if (field.type === 'secret' && typeof value === 'string' && value) result = result.replaceAll(value, '[REDACTED]')
    }
    return result
  }
  saveSettings(id: string, values: ExtensionSettings): boolean {
    const runtime = this.runtimes.get(id)
    if (!runtime || runtime.entry.manifest.settings.some(field => !validSetting(field, values[field.key]))) return false
    const previous = runtime.snapshot
    runtime.snapshot = { ...previous, settings: normalizeSettings(runtime.entry.manifest, values) }
    if (!this.persist(runtime, ['starting', 'active', 'offline'].includes(previous.state))) { runtime.snapshot = previous; return false }
    if (id === 'propresenter-follower') this.publishFollow(null)
    for (const listener of runtime.listeners) {
      try { listener() } catch { this.stop(runtime); this.persist(runtime, false); this.update(runtime, 'error', 'Extension settings listener failed'); break }
    }
    for (const listener of this.listeners) listener()
    return true
  }
  getRememberLastServer(id: string): boolean {
    try {
      const raw = this.storage.getItem(extensionStorageKey(id))
      return raw ? JSON.parse(raw).rememberLastServer === true : false
    } catch { return false }
  }
  setRememberLastServer(id: string, remember: boolean): void {
    try {
      const key = extensionStorageKey(id)
      const raw = this.storage.getItem(key)
      const data = raw ? JSON.parse(raw) : {}
      data.rememberLastServer = remember
      if (!remember) {
        delete data.rememberedHost
      }
      this.storage.setItem(key, JSON.stringify(data))
    } catch { /* ignore */ }
  }
  getRememberedHost(id: string): string {
    try {
      const raw = this.storage.getItem(extensionStorageKey(id))
      return raw && JSON.parse(raw).rememberLastServer ? String(JSON.parse(raw).rememberedHost ?? '') : ''
    } catch { return '' }
  }
  recordSuccessfulConnection(id: string, host: string): void {
    try {
      const key = extensionStorageKey(id)
      const raw = this.storage.getItem(key)
      const data = raw ? JSON.parse(raw) : {}
      if (data.rememberLastServer && host && typeof host === 'string') {
        data.rememberedHost = host
        this.storage.setItem(key, JSON.stringify(data))
      }
    } catch { /* ignore */ }
  }
  dispose() {
    for (const runtime of this.runtimes.values()) { this.stop(runtime); this.update(runtime, 'disabled') }
    this.listeners.clear()
    this.followListeners.clear()
  }
}
export type { PresentationCheckData }
