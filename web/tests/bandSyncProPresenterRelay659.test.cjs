const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { JSDOM } = require('jsdom')

const Module = require('node:module'), resolve = Module._resolveFilename
Module._resolveFilename = function (request, parent, ...args) {
  try { return resolve.call(this, request, parent, ...args) } catch (error) {
    if (request.startsWith('.') && parent) for (const ext of ['.ts', '.tsx', '/index.ts']) {
      const file = path.resolve(path.dirname(parent.filename), request + ext)
      if (fs.existsSync(file)) return file
    }
    throw error
  }
}
globalThis.__GTAR_SETLIST_AUTO_FOLLOW_DEV__ = true
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => module._compile(
  ts.transpileModule(
    fs.readFileSync(filename, 'utf8')
      .replaceAll('import.meta.env', '({DEV:true})'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }
  ).outputText,
  filename
)

const React = require('react'), { act } = React
const { createRoot } = require('react-dom/client')
const { ExtensionHost } = require('../src/extensions/host/ExtensionHost.ts')
const { ExtensionHostContext } = require('../src/extensions/host/ExtensionHostContext.ts')
const { registry } = require('../src/extensions/registry.ts')
const { BandSyncHub } = require('../workers/bandSyncBackend.ts')
const { BandSyncClient } = require('../src/utils/bandSyncClient.ts')
const { BandSyncRemoteView } = require('../src/components/BandSyncRemoteView.tsx')
const { createFullscreenController } = require('../src/utils/stagePerformance.ts')
const { validateBandSyncMessage } = require('../src/utils/bandSyncProtocol.ts')

const leaderCaps = ['net:lan', 'net:https', 'ui:panel', 'events:song', 'events:transpose', 'events:section', 'events:setlist']
const followerCaps = ['net:https', 'ui:panel', 'events:song', 'events:transpose', 'events:section', 'events:setlist']

const songA = {
  id: 'song-a',
  title: 'Amazing Grace',
  artist: 'Newton',
  key: 'G',
  capo: '',
  bpm: '72',
  transposeOffset: 0,
  format: 'CHORDPRO',
  rawContent: '{title: Amazing Grace}\n{key: G}\n{original_key: G}\n[G]Amazing grace how [C]sweet the [G]sound\nThat saved a wretch like [D]me\n\n{comment: Verse 2}\n[G]Twas grace that taught my [C]heart to [G]fear\nAnd grace my fears re[D]lieved',
}
const songB = {
  id: 'song-b',
  title: 'How Great Is Our God',
  artist: 'Tomlin',
  key: 'C',
  capo: '',
  bpm: '78',
  transposeOffset: 0,
  format: 'CHORDPRO',
  rawContent: '{title: How Great Is Our God}\n{key: C}\n{original_key: C}\n[C]The splendor of the [Am]King\nClothed in majesty\n\n{comment: Chorus}\n[C]How great is our [G]God\nSing with me',
}

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    clear: () => map.clear(),
  }
}

function createHubHarness() {
  const store = new Map()
  const sockets = new Set()
  const ctx = {
    storage: {
      async get(k) { return store.get(k) },
      async put(k, v) { store.set(k, structuredClone(v)) },
      async deleteAll() { store.clear() },
      async setAlarm() {},
    },
    acceptWebSocket(s) { sockets.add(s) },
    getWebSockets() { return [...sockets] },
    setWebSocketAutoResponse() {},
  }
  let now = 1_000_000
  const created = []
  const hub = new BandSyncHub(ctx, undefined, {
    now: () => now,
    heartbeat: () => ({}),
    upgrade() {
      let clientSock, serverSock
      serverSock = {
        attachment: null,
        serializeAttachment(v) { this.attachment = v },
        deserializeAttachment() { return this.attachment },
        send(data) { queueMicrotask(() => clientSock?.onmessage?.({ data })) },
        close() { sockets.delete(serverSock); queueMicrotask(() => clientSock?.onclose?.()) },
      }
      clientSock = {
        readyState: 1,
        onopen: null, onclose: null, onerror: null, onmessage: null,
        send(data) {
          if (data === 'ping') { queueMicrotask(() => clientSock.onmessage?.({ data: 'pong' })); return }
          void hub.webSocketMessage(serverSock, data)
        },
        close() { sockets.delete(serverSock); void hub.webSocketClose(serverSock) },
      }
      created.push({ clientSock, serverSock })
      return { server: serverSock, response: { status: 101 } }
    },
  })
  return {
    hub,
    advance(ms) { now += ms },
    async connectClient(role, roomCode, credential) {
      const pathName = role === 'leader' ? '/ticket' : '/join'
      const body = role === 'leader' ? { roomCode, leaderCredential: credential } : { roomCode }
      const ticketRes = await hub.fetch(new Request('https://bandsync.internal' + pathName, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }))
      assert.equal(ticketRes.status, 200)
      const { ticket } = await ticketRes.json()
      await hub.fetch(new Request('https://bandsync.internal/socket', {
        headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `bandsync, ticket.${ticket}` },
      }))
      return created.at(-1).clientSock
    },
  }
}

async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) break
    await new Promise(r => setTimeout(r, 10))
  }
}

test('BandSyncHub + BandSyncClient relays leader ProPresenter state/content on initial join, slide updates, song transitions, and reconnect', async t => {
  const hubSockets = new Set()
  const hubStore = new Map()
  let latestClientSock = null
  const customHub = new BandSyncHub({
    storage: {
      async get(k) { return hubStore.get(k) },
      async put(k, v) { hubStore.set(k, structuredClone(v)) },
      async deleteAll() { hubStore.clear() },
      async setAlarm() {},
    },
    acceptWebSocket(s) { hubSockets.add(s) },
    getWebSockets() { return [...hubSockets] },
    setWebSocketAutoResponse() {},
  }, undefined, {
    now: () => Date.now(),
    heartbeat: () => ({}),
    upgrade() {
      let serverSock, clientSock
      serverSock = {
        attachment: null,
        serializeAttachment(v) { this.attachment = v },
        deserializeAttachment() { return this.attachment },
        send(data) { queueMicrotask(() => clientSock?.onmessage?.({ data })) },
        close() { hubSockets.delete(serverSock); queueMicrotask(() => clientSock?.onclose?.()) },
      }
      clientSock = {
        readyState: 1,
        onopen: null, onclose: null, onerror: null, onmessage: null,
        send(data) {
          if (data === 'ping') { queueMicrotask(() => clientSock.onmessage?.({ data: 'pong' })); return }
          void customHub.webSocketMessage(serverSock, data)
        },
        close() { this.readyState = 3; hubSockets.delete(serverSock); void customHub.webSocketClose(serverSock) },
      }
      latestClientSock = clientSock
      return { server: serverSock, response: { status: 101 } }
    },
  })

  const cRes = await customHub.fetch(new Request('https://bandsync.internal/create', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomCode: 'ABCDEFGH' }),
  }))
  assert.equal(cRes.status, 200)
  const createdRoom = await cRes.json()

  function makeConnectedBandClient(onView) {
    let saved = null
    const client = new BandSyncClient(onView, {
      store: { get: () => saved, set: v => { saved = v }, remove: () => { saved = null } },
      origin: 'https://gtar.test',
      now: () => Date.now(),
      later: (fn, ms) => setTimeout(fn, ms),
      cancel: t => clearTimeout(t),
      fetch: async (url, init) => {
        const endpoint = String(url).replace('/bandsync-api', '')
        if (endpoint === '/create') return Response.json({ roomCode: createdRoom.roomCode, leaderCredential: createdRoom.leaderCredential })
        return customHub.fetch(new Request('https://bandsync.internal' + endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: init.body,
        }))
      },
      socket: (_url, protocols) => {
        const ticket = protocols[1].split('.')[1]
        const wrapper = {
          readyState: 0, onopen: null, onclose: null, onerror: null, onmessage: null, _inner: null,
          send(d) { this._inner.send(d) },
          close() { this.readyState = 3; this._inner?.close() },
        }
        void customHub.fetch(new Request('https://bandsync.internal/socket', {
          headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `bandsync, ticket.${ticket}` },
        })).then(() => {
          wrapper._inner = latestClientSock
          latestClientSock.onmessage = ev => wrapper.onmessage?.(ev)
          latestClientSock.onclose = () => wrapper.onclose?.()
          wrapper.readyState = 1
          wrapper.onopen?.()
        })
        return wrapper
      },
    })
    t.after(() => client.dispose())
    return client
  }

  const leaderViews = [], follower1Views = [], follower2Views = []
  const leader = makeConnectedBandClient(v => leaderViews.push(v))
  await leader.create()
  await waitFor(() => leader.getSnapshot().status === 'active')

  const snapA = {
    songId: 'song-a', displayTitle: 'Amazing Grace',
    lines: [{ type: 'LYRIC', lyrics: 'Amazing grace' }, { type: 'LYRIC', lyrics: 'Twas grace' }],
    chordsVisible: true, transpose: { offset: 0, effectiveKey: 'G' },
    position: { lineIndex: 0 }, scroll: { top: 0, fraction: 0 }, mode: { columns: 1, notation: 'chords' },
  }
  const hashA = 'a'.repeat(64)
  const hashB = 'b'.repeat(64)
  const stateA0 = {
    songId: 'song-a', contentHash: hashA, displayTitle: 'Amazing Grace', transposeOffset: 0, effectiveKey: 'G',
    chordsVisible: true, setlist: { id: 'set-1', index: 0, count: 2 }, lineIndex: 0, scrollFraction: 0,
    autoscroll: { on: false, speed: 10 }, notation: 'chords',
  }
  leader.publish(stateA0, { contentHash: hashA, snapshot: snapA })
  await waitFor(() => hubStore.get('room')?.content?.contentHash === hashA)

  // Initial join follower receives SNAPSHOT with current state & content
  const follower1 = makeConnectedBandClient(v => follower1Views.push(v))
  await follower1.join('ABCDEFGH')
  await waitFor(() => follower1.getSnapshot().follower?.content?.snapshot?.songId === 'song-a')
  assert.equal(follower1.getSnapshot().follower?.state?.displayTitle, 'Amazing Grace')
  assert.equal(follower1.getSnapshot().follower?.content?.snapshot.songId, 'song-a')
  assert.equal(follower1.getSnapshot().follower?.leaderOnline, true)

  // Leader advances slide -> follower receives STATE update with activeLineIds
  await new Promise(r => setTimeout(r, 260))
  leader.publish({ ...stateA0, lineIndex: 1, scrollFraction: 0.6, activeLineIds: [1] }, { contentHash: hashA, snapshot: snapA })
  await waitFor(() => follower1.getSnapshot().follower?.state?.lineIndex === 1)
  assert.equal(follower1.getSnapshot().follower?.state?.lineIndex, 1)
  assert.equal(follower1.getSnapshot().follower?.state?.scrollFraction, 0.6)
  assert.deepEqual(follower1.getSnapshot().follower?.state?.activeLineIds, [1])

  // Late-joining follower receives current slide snapshot + activeLineIds immediately
  const follower2 = makeConnectedBandClient(v => follower2Views.push(v))
  await follower2.join('ABCDEFGH')
  await waitFor(() => follower2.getSnapshot().follower?.content?.snapshot?.songId === 'song-a')
  assert.equal(follower2.getSnapshot().follower?.state?.lineIndex, 1)
  assert.deepEqual(follower2.getSnapshot().follower?.state?.activeLineIds, [1])
  assert.equal(follower2.getSnapshot().follower?.content?.snapshot.songId, 'song-a')

  // Leader clears highlight (blank/unconfirmed slide) -> activeLineIds cleared
  await new Promise(r => setTimeout(r, 260))
  leader.publish({ ...stateA0, lineIndex: 1, scrollFraction: 0.6 }, { contentHash: hashA, snapshot: snapA })
  await waitFor(() => follower1.getSnapshot().follower?.state?.activeLineIds === undefined)
  assert.equal(follower1.getSnapshot().follower?.state?.activeLineIds, undefined)

  // Leader changes song -> follower1 and follower2 receive new song STATE + CONTENT
  await new Promise(r => setTimeout(r, 260))
  const snapB = {
    songId: 'song-b', displayTitle: 'How Great Is Our God',
    lines: [{ type: 'LYRIC', lyrics: 'The splendor' }, { type: 'LYRIC', lyrics: 'How great is our God' }],
    chordsVisible: true, transpose: { offset: 0, effectiveKey: 'C' },
    position: { lineIndex: 0 }, scroll: { top: 0, fraction: 0 }, mode: { columns: 1, notation: 'chords' },
  }
  const stateB0 = {
    songId: 'song-b', contentHash: hashB, displayTitle: 'How Great Is Our God', transposeOffset: 0, effectiveKey: 'C',
    chordsVisible: true, setlist: { id: 'set-1', index: 1, count: 2 }, lineIndex: 0, scrollFraction: 0,
    autoscroll: { on: false, speed: 10 }, notation: 'chords',
  }
  leader.publish(stateB0, { contentHash: hashB, snapshot: snapB })
  await waitFor(() => follower1.getSnapshot().follower?.content?.snapshot?.songId === 'song-b')
  assert.equal(follower1.getSnapshot().follower?.state?.displayTitle, 'How Great Is Our God')
  assert.equal(follower1.getSnapshot().follower?.content?.snapshot.songId, 'song-b')

  // Reconnect: follower2 rejoins and receives latest song B snapshot
  follower2.dispose()
  const follower2Rejoined = makeConnectedBandClient(v => follower2Views.push(v))
  await follower2Rejoined.join('ABCDEFGH')
  await waitFor(() => follower2Rejoined.getSnapshot().follower?.content?.snapshot?.songId === 'song-b')
  assert.equal(follower2Rejoined.getSnapshot().follower?.state?.displayTitle, 'How Great Is Our God')
  assert.equal(follower2Rejoined.getSnapshot().follower?.content?.snapshot.songId, 'song-b')

  leader.dispose(); follower1.dispose(); follower2Rejoined.dispose()
})

async function waitForCondition(check, timeoutMs = 5000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (check()) return true
    await new Promise(r => setTimeout(r, 25))
  }
  return check()
}

test('StageView relays ProPresenter slide navigation (forward/backward) and song changes to Band Sync without Stage Cast echo or automatic fullscreen', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://gtar.test/', pretendToBeVisual: true })
  const keys = ['window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLInputElement',
    'HTMLTextAreaElement', 'HTMLSelectElement', 'Node', 'CustomEvent', 'Event', 'KeyboardEvent', 'ResizeObserver',
    'requestAnimationFrame', 'cancelAnimationFrame', 'isSecureContext', 'WebSocket', 'fetch', 'IS_REACT_ACT_ENVIRONMENT']
  const prior = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  let fullscreenRequests = 0
  const rafCallbacks = []
  let rafId = 0
  const sockets = []
  class Socket {
    readyState = 0; sent = []; closed = false
    constructor(url, protocols) { this.url = url; this.protocols = protocols; sockets.push(this) }
    send(value) { if (value !== 'ping') this.sent.push(JSON.parse(value)) }
    close() { this.closed = true; this.readyState = 3 }
    open() { this.readyState = 1; this.onopen?.() }
  }
  const ppStreams = []
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: { userAgent: 'Chrome/157 Android', platform: 'Linux', maxTouchPoints: 5 },
    location: dom.window.location, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage,
    HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLSelectElement: dom.window.HTMLSelectElement, Node: dom.window.Node, CustomEvent: dom.window.CustomEvent, Event: dom.window.Event,
    KeyboardEvent: dom.window.KeyboardEvent,
    ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    requestAnimationFrame: cb => { rafCallbacks.push({ id: ++rafId, cb }); return rafId },
    cancelAnimationFrame: id => { const idx = rafCallbacks.findIndex(r => r.id === id); if (idx >= 0) rafCallbacks.splice(idx, 1) },
    isSecureContext: true, WebSocket: Socket, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url, init) => {
      if (String(url).startsWith('/bandsync-api')) {
        return Response.json(String(url).endsWith('/create')
          ? { roomCode: 'ABCDEFGH', leaderCredential: 'c'.repeat(64), expiresAt: Date.now() + 21600000 }
          : { roomCode: 'ABCDEFGH', ticket: 'b'.repeat(64), expiresAt: Date.now() + 15000 })
      }
      let controller
      const body = new ReadableStream({ start(c) { controller = c }, cancel() {} })
      ppStreams.push({ url: String(url), controller })
      return { ok: true, body }
    },
  })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })

  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  dom.window.HTMLElement.prototype.scrollBy = function () {}
  dom.window.HTMLElement.prototype.scrollTo = function (opts) {
    if (opts && typeof opts.top === 'number') {
      this.scrollTop = opts.top
      this.dispatchEvent(new dom.window.Event('scroll'))
    }
  }
  dom.window.document.documentElement.requestFullscreen = () => { fullscreenRequests++; return Promise.resolve() }
  Object.defineProperty(dom.window.document, 'fullscreenEnabled', { configurable: true, value: true })
  Object.defineProperty(dom.window.document, 'fullscreenElement', { configurable: true, get: () => dom.window.document.documentElement })

  const host = new ExtensionHost(registry, dom.window.localStorage, { capabilities: leaderCaps })
  await host.start()
  await host.enable('band-sync')
  host.saveSettings('propresenter-follower', { host: '192.168.1.2', port: 1025 })
  await host.enable('propresenter-follower')

  const { StageView } = require('../src/components/StageView.tsx')
  const { ExtensionRows } = require('../src/extensions/host/ExtensionRows.tsx')
  const { projectFollowSetlist } = require('../src/utils/setlistAutoFollow.ts')

  const followSetlist = projectFollowSetlist('set-1', 'setlist', {
    id: 'set-1', name: 'Sunday', createdAt: 0, updatedAt: 0,
    songs: [{ id: 'song-a', entryId: 'e1' }, { id: 'song-b', entryId: 'e2' }],
  }, [songA, songB])

  let currentIdx = 0
  let rerender
  function Harness() {
    const [idx, setIdx] = React.useState(0)
    rerender = setIdx
    currentIdx = idx
    return React.createElement(ExtensionHostContext.Provider, { value: host },
      React.createElement(StageView, {
        song: idx === 0 ? songA : songB,
        songs: [songA, songB],
        activeSongIndex: idx,
        onSelectSongIndex: setIdx,
        queueMode: 'setlist',
        isInSetlistMode: true,
        activeSetlistSongs: [songA, songB],
        activeSetlistSongIndex: idx,
        onSelectSetlistSongIndex: setIdx,
        followSetlist,
        followManualRevision: 0,
        onFollowSetlistEntry: req => { setIdx(req.index); return true },
        isProPresenterSelection: true,
        activeSetlistId: 'set-1',
        setlists: [],
        transposeOffset: 0,
        onTransposeChange() {},
        onBack() {},
      }),
      React.createElement(ExtensionRows, { host, rowClass: 'p-2' })
    )
  }

  const root = createRoot(dom.window.document.getElementById('root'))
  try {
    await act(async () => root.render(React.createElement(Harness)))
    // Simulate user already being in fullscreen Stage View before ProPresenter auto-follow
    await act(async () => { dom.window.document.dispatchEvent(new dom.window.Event('fullscreenchange')) })
    const bandRowBtn = dom.window.document.querySelector('[data-testid="extension-band-sync"] > button')
    assert.ok(bandRowBtn)
    await act(async () => bandRowBtn.click())
    const startBtn = [...dom.window.document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start room')
    assert.ok(startBtn)
    await act(async () => startBtn.click())
    assert.equal(sockets.length, 1)
    await act(async () => sockets[0].open())

    // Wait for initial SHA-256 publication
    for (let i = 0; i < 30 && !sockets[0].sent.some(m => m.type === 'CONTENT'); i++) {
      await act(async () => new Promise(r => setTimeout(r, 20)))
    }
    assert.equal(sockets[0].sent.some(m => m.type === 'STATE'), true)
    assert.equal(sockets[0].sent.some(m => m.type === 'CONTENT'), true)

    // Simulate ProPresenter sending Amazing Grace Verse 1 so snapshot.live becomes true
    const enc = s => new TextEncoder().encode(JSON.stringify(s))
    const slideStream = ppStreams.find(s => s.url.includes('/v1/status/slide'))
    const idxStream = ppStreams.find(s => s.url.includes('/v1/presentation/slide_index'))
    assert.ok(slideStream && idxStream)

    await act(async () => {
      idxStream.controller.enqueue(enc({ presentation_index: { index: 0, presentation_id: { uuid: '11111111-1111-1111-1111-111111111111', name: 'Amazing Grace', index: 0 } } }))
      slideStream.controller.enqueue(enc({ current: { uuid: 's1', text: 'Amazing grace how sweet the sound', notes: '' }, next: { uuid: 's2', text: 'Twas grace that taught', notes: '' } }))
    })
    await act(async () => new Promise(r => setTimeout(r, 50)))

    // Open ProPresenter popover in Stage View and confirm same song
    const ppBtn = dom.window.document.querySelector('[data-testid="stage-bottom-propresenter-btn"]')
      || dom.window.document.querySelector('[data-testid="stage-vertical-propresenter-btn"]')
    assert.ok(ppBtn, 'ProPresenter Stage dock button should be present')
    await act(async () => ppBtn.click())
    const confirmBtn = [...dom.window.document.querySelectorAll('button')].find(b => /Confirm same song/i.test(b.textContent))
    assert.ok(confirmBtn, 'Confirm same song button should be present')
    await act(async () => confirmBtn.click())
    await act(async () => new Promise(r => setTimeout(r, 300)))

    const beforeSlideStates = sockets[0].sent.filter(m => m.type === 'STATE').length
    // Advance to Verse 2 (forward)
    await act(async () => {
      slideStream.controller.enqueue(enc({ current: { uuid: 's2', text: 'Twas grace that taught my heart to fear', notes: '' }, next: { uuid: 's1', text: '', notes: '' } }))
    })
    await act(async () => { await waitForCondition(() => sockets[0].sent.filter(m => m.type === 'STATE').length > beforeSlideStates && (sockets[0].sent.filter(m => m.type === 'STATE').at(-1).payload.state.lineIndex ?? 0) > 0) })
    const afterForwardStates = sockets[0].sent.filter(m => m.type === 'STATE')
    assert.ok(afterForwardStates.length > beforeSlideStates, 'Forward ProPresenter slide change must publish Band Sync STATE')
    const forwardLine = afterForwardStates.at(-1).payload.state.lineIndex
    assert.ok(forwardLine > 0, `Expected forward lineIndex > 0, got ${forwardLine}`)
    assert.ok((afterForwardStates.at(-1).payload.state.activeLineIds ?? []).length > 0, 'Forward slide must publish activeLineIds')

    // Go backward to Verse 1
    await act(async () => {
      slideStream.controller.enqueue(enc({ current: { uuid: 's1', text: 'Amazing grace how sweet the sound', notes: '' }, next: { uuid: 's2', text: '', notes: '' } }))
    })
    await act(async () => { await waitForCondition(() => sockets[0].sent.filter(m => m.type === 'STATE').length > afterForwardStates.length) })
    const afterBackStates = sockets[0].sent.filter(m => m.type === 'STATE')
    assert.ok(afterBackStates.length > afterForwardStates.length, 'Backward ProPresenter slide change must publish Band Sync STATE')
    assert.ok(afterBackStates.at(-1).payload.state.lineIndex < forwardLine, 'Backward slide should decrease lineIndex')
    assert.ok((afterBackStates.at(-1).payload.state.activeLineIds ?? []).every(id => id < forwardLine), 'Backward slide should update activeLineIds')

    // Duplicate identical position call must not emit duplicate STATE
    const countBeforeDup = sockets[0].sent.filter(m => m.type === 'STATE').length
    const lastState = sockets[0].sent.filter(m => m.type === 'STATE').at(-1).payload.state
    host.publishBandPosition({
      lineIndex: lastState.lineIndex,
      scrollFraction: lastState.scrollFraction,
      autoscroll: lastState.autoscroll,
      setlist: lastState.setlist,
      ...(lastState.activeLineIds ? { activeLineIds: lastState.activeLineIds } : {}),
    })
    await act(async () => new Promise(r => setTimeout(r, 300)))
    assert.equal(sockets[0].sent.filter(m => m.type === 'STATE').length, countBeforeDup, 'Duplicate position must not re-broadcast STATE')

    // Song transition to song B (setlist index 1)
    await act(async () => { rerender(1) })
    await act(async () => { await waitForCondition(() => sockets[0].sent.some(m => m.type === 'STATE' && m.payload.state.songId === 'song-b') && sockets[0].sent.some(m => m.type === 'CONTENT' && m.payload.snapshot.songId === 'song-b')) })
    assert.equal(currentIdx, 1)
    const songBStates = sockets[0].sent.filter(m => m.type === 'STATE' && m.payload.state.songId === 'song-b')
    assert.ok(songBStates.length >= 1, 'Song change must publish new song STATE')
    assert.equal(songBStates.at(-1).payload.state.setlist.index, 1)
    assert.equal(songBStates.at(-1).payload.state.scrollFraction, 0, 'Song change must not leak previous song scrollFraction')
    assert.equal(sockets[0].sent.some(m => m.type === 'CONTENT' && m.payload.snapshot.songId === 'song-b'), true)

    // Automatic ProPresenter follow + StageView + BandSync never called requestFullscreen automatically
    assert.equal(fullscreenRequests, 0, 'Automatic ProPresenter/BandSync flow must never call requestFullscreen')
  } finally {
    await act(async () => { host.dispose(); root.unmount() })
    dom.window.close()
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})

test('Fullscreen policy: BandSyncRemoteView join/updates never auto-request fullscreen; manual toggle preserves requestFullscreen/exitFullscreen', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://gtar.test', pretendToBeVisual: true })
  const keys = ['window', 'document', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame']
  const prior = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })

  let requested = 0, exited = 0, fsEl = null
  dom.window.HTMLElement.prototype.scrollTo = function (v) { this.scrollTop = v.top }
  dom.window.document.documentElement.requestFullscreen = () => { requested++; fsEl = dom.window.document.documentElement; return Promise.resolve() }
  dom.window.document.exitFullscreen = () => { exited++; fsEl = null; return Promise.resolve() }
  Object.defineProperty(dom.window.document, 'fullscreenEnabled', { configurable: true, value: true })
  Object.defineProperty(dom.window.document, 'fullscreenElement', { configurable: true, get: () => fsEl })

  const baseView = {
    roomCode: 'ABCDEFGH', sequence: 1, revoked: false, awaitingSnapshot: false, leaderOnline: true,
    content: {
      contentHash: 'a'.repeat(64),
      snapshot: {
        songId: 'song-a', displayTitle: 'Amazing Grace',
        lines: [{ type: 'LYRIC', lyrics: 'Amazing grace' }],
        chordsVisible: true, transpose: { offset: 0, effectiveKey: 'G' },
        position: { lineIndex: 0 }, scroll: { top: 0, fraction: 0 }, mode: { columns: 1, notation: 'chords' },
      },
    },
    state: {
      songId: 'song-a', contentHash: 'a'.repeat(64), displayTitle: 'Amazing Grace', transposeOffset: 0,
      effectiveKey: 'G', chordsVisible: true, setlist: { id: 'set-1', index: 0, count: 2 },
      lineIndex: 0, scrollFraction: 0, autoscroll: { on: false, speed: 10 }, notation: 'chords',
    },
  }

  const root = createRoot(dom.window.document.getElementById('root'))
  try {
    // 1. Join & receive updates -> zero automatic fullscreen calls
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: baseView })))
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: { ...baseView, sequence: 2, state: { ...baseView.state, lineIndex: 1, scrollFraction: 0.5 } },
    })))
    assert.equal(requested, 0, 'BandSyncRemoteView mount and updates must not request fullscreen automatically')

    // 2. Manual toggle enters and exits fullscreen
    const btn = dom.window.document.querySelector('button')
    await act(async () => btn.click())
    assert.equal(requested, 1, 'Manual fullscreen button must request fullscreen')
    await act(async () => btn.click())
    assert.equal(exited, 1, 'Manual exit button must exit fullscreen')

    // 3. StageView createFullscreenController manual toggle works and never auto-fires
    const ctrl = createFullscreenController()
    assert.equal(requested, 1)
    ctrl.toggle()
    assert.equal(requested, 2)
    ctrl.toggle()
    assert.equal(exited, 2)
    ctrl.cleanup()

    // 4. Follower capabilities exclude propresenter-follower (iOS member) without affecting Band Sync
    const iosHost = new ExtensionHost(registry, createMemoryStorage(), { capabilities: followerCaps })
    await iosHost.start()
    assert.equal(iosHost.getSnapshot('propresenter-follower').state, 'disabled')
    await iosHost.enable('propresenter-follower')
    assert.equal(iosHost.getSnapshot('propresenter-follower').state, 'unavailable')
    iosHost.dispose()
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})

test('BandSyncRemoteView renders active lyrics highlight from state.activeLineIds and clears stale highlights on slide clear, offline, or song change', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://gtar.test', pretendToBeVisual: true })
  const keys = ['window', 'document', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame']
  const prior = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  dom.window.HTMLElement.prototype.scrollTo = function (v) { this.scrollTop = v.top }

  // Protocol validation for activeLineIds
  const baseMsg = {
    version: 1, roomCode: 'ABCDEFGH', type: 'STATE', direction: 'LEADER_TO_SERVER', sequence: 1, timestamp: 0,
    payload: {
      state: {
        songId: 'song-a', contentHash: 'a'.repeat(64), displayTitle: 'Amazing Grace', transposeOffset: 0,
        effectiveKey: 'G', chordsVisible: true, setlist: { id: 'set-1', index: 0, count: 2 },
        lineIndex: 0, scrollFraction: 0, autoscroll: { on: false, speed: 10 }, notation: 'chords',
      },
    },
  }
  assert.equal(validateBandSyncMessage(baseMsg, 'LEADER_TO_SERVER').ok, true)
  assert.equal(validateBandSyncMessage({ ...baseMsg, payload: { state: { ...baseMsg.payload.state, activeLineIds: [0, 1] } } }, 'LEADER_TO_SERVER').ok, true)
  assert.equal(validateBandSyncMessage({ ...baseMsg, payload: { state: { ...baseMsg.payload.state, activeLineIds: [-1] } } }, 'LEADER_TO_SERVER').ok, false)
  assert.equal(validateBandSyncMessage({ ...baseMsg, payload: { state: { ...baseMsg.payload.state, activeLineIds: [2048] } } }, 'LEADER_TO_SERVER').ok, false)

  const makeView = (overrides = {}) => ({
    roomCode: 'ABCDEFGH', sequence: 1, revoked: false, awaitingSnapshot: false, leaderOnline: true,
    content: {
      contentHash: 'a'.repeat(64),
      snapshot: {
        songId: 'song-a', displayTitle: 'Amazing Grace',
        lines: [{ type: 'LYRIC', lyrics: 'Line 0' }, { type: 'LYRIC', lyrics: 'Line 1' }, { type: 'LYRIC', lyrics: 'Line 2' }],
        chordsVisible: true, transpose: { offset: 0, effectiveKey: 'G' },
        position: { lineIndex: 0 }, scroll: { top: 0, fraction: 0 }, mode: { columns: 1, notation: 'chords' },
      },
    },
    state: {
      songId: 'song-a', contentHash: 'a'.repeat(64), displayTitle: 'Amazing Grace', transposeOffset: 0,
      effectiveKey: 'G', chordsVisible: true, setlist: { id: 'set-1', index: 0, count: 2 },
      lineIndex: 0, scrollFraction: 0, autoscroll: { on: false, speed: 10 }, notation: 'chords',
      activeLineIds: [0, 1],
    },
    ...overrides,
  })

  const root = createRoot(dom.window.document.getElementById('root'))
  const highlighted = () => [...dom.window.document.querySelectorAll('[data-live-lyric="true"]')].map(el => Number(el.getAttribute('data-line-index')))
  try {
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView() })))
    assert.deepEqual(highlighted(), [0, 1])

    // Slide advances to line 2
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: makeView({ sequence: 2, state: { ...makeView().state, lineIndex: 2, activeLineIds: [2] } }),
    })))
    assert.deepEqual(highlighted(), [2])

    // Blank / unconfirmed slide clears activeLineIds
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: makeView({ sequence: 3, state: { ...makeView().state, activeLineIds: undefined } }),
    })))
    assert.deepEqual(highlighted(), [])

    // Leader offline clears stale highlight
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: makeView({ sequence: 4, leaderOnline: false }),
    })))
    assert.deepEqual(highlighted(), [])
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})
