const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, filename)
const { ObjectFrames, SlideDedupe, buildUrl, paths, activePath, activate, retryDelay } = require('../src/extensions/propresenter-follower/index.ts')
const { registry, proPresenterAvailability } = require('../src/extensions/registry.ts')
const { ExtensionHost } = require('../src/extensions/host/ExtensionHost.ts')
const { validSetting } = require('../src/extensions/host/settings.ts')
globalThis.document = undefined
globalThis.isSecureContext = undefined
const savedProperties = new WeakMap()
function property(t, object, key, value) {
  let saved = savedProperties.get(t)
  if (!saved) {
    saved = []
    savedProperties.set(t, saved)
    t.after(() => { for (const restore of saved.reverse()) restore() })
  }
  const descriptor = Object.getOwnPropertyDescriptor(object, key)
  Object.defineProperty(object, key, { configurable: true, writable: true, value })
  const restore = () => descriptor ? Object.defineProperty(object, key, descriptor) : delete object[key]
  saved.push(restore)
  return { mock: { restore } }
}
const bytes = text => new TextEncoder().encode(text)
// OWNER_TESTED: real ProPresenter 7.13 curl response (no chunked), verbatim.
const realPresentationRaw = '{"presentation_index":{"index":0,"presentation_id":{"uuid":"b84615d0-1d75-4f8d-ac64-d09543b7a641","name":"Amazing Grace (My Chains Are Gone)","index":0}}}'
const realPresentation = JSON.parse(realPresentationRaw)
const realPresentationName = realPresentation.presentation_index.presentation_id.name
const state = (a = '', b = '', text = a) => ({ current: { uuid: a, text, notes: '' }, next: { uuid: b, text: b, notes: '' } })
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }

test('object framing: pretty multiline, multiple objects, arbitrary byte splits, UTF-8 and escaped braces', () => {
  const objects = [{ text: 'é🎸 { [ } \\" quote " end', nested: [{ a: 1 }] }, state('A', 'B')]
  const encoded = bytes(objects.map(o => JSON.stringify(o, null, 2)).join('\r\n\r\n'))
  for (let split = 0; split <= encoded.length; split++) {
    const parser = new ObjectFrames()
    assert.deepEqual([...parser.push(encoded.slice(0, split)), ...parser.push(encoded.slice(split))], objects)
    parser.finish()
  }
  const parser = new ObjectFrames(), output = []
  for (const byte of encoded) output.push(...parser.push(Uint8Array.of(byte)))
  assert.deepEqual(output, objects)
})
test('malformed, incomplete, oversized and invalid UTF-8 frames fail', () => {
  for (const text of ['[]', 'garbage', '{"x":}', '{]', '{"x":1} nope', '{"x":"\n"}', '{"x":"' + 'a'.repeat(1024 * 1024)]) {
    assert.throws(() => new ObjectFrames().push(bytes(text)))
  }
  const parser = new ObjectFrames(); parser.push(bytes('{"x":'))
  assert.throws(() => parser.finish())
  assert.throws(() => new ObjectFrames().push(Uint8Array.of(0xff)))
})
test('dedupe accepts initial empty, A/B/A, backward and either UUID change; suppresses repeats', () => {
  const d = new SlideDedupe()
  assert.deepEqual([state(), state(), state('A', 'B'), state('B', 'C'), state('A', 'B'), state('A', 'C'), state('A', 'C')].map(s => d.accept(s)), [true, false, true, true, true, true, false])
})
test('validated host and fixed URL allowlist reject URL injection and invalid IPv4 in settings and transport', () => {
  for (const host of ['http://abc', 'abc/path', 'abc:1025', 'u@abc', 'abc?q=x', 'abc#x', '', ' abc', 'abc\\x', '256.1.1.1', '127.1', '0x7f000001', '0127.0.0.1', '-bad', 'bad.', '[::1]']) {
    assert.throws(() => buildUrl(host, paths[0]), host)
    assert.equal(validSetting(registry[0].manifest.settings[0], host), false, host)
  }
  for (const host of ['192.168.1.2', 'propresenter.local', 'my-host', 'localhost']) {
    for (const path of paths) assert.equal(buildUrl(host, path), `http://${host}:1025${path}?chunked=true`)
  }
  assert.throws(() => buildUrl('abc', '/v1/presentation/focused'))
  assert.equal(validSetting(registry[0].manifest.settings[1], 1026), false)
})
test('capability detection excludes iOS, desktop iPadOS, Firefox, insecure or missing APIs', t => {
  property(t, globalThis, 'isSecureContext', true)
  for (const [ua, platform, touch, expected] of [
    ['Chrome/157 Android', 'Linux', 5, true], ['Chrome/157 Windows', 'Win32', 0, true],
    ['CriOS/157 iPhone', 'iPhone', 5, false], ['Chrome/157 iPad', 'iPad', 5, false],
    ['Chrome/157 Macintosh', 'MacIntel', 5, false], ['Version/18 Safari/605 Macintosh', 'MacIntel', 5, false],
    ['Firefox/140', 'Linux', 0, false],
  ]) {
    property(t, globalThis, 'navigator', { userAgent: ua, platform, maxTouchPoints: touch })
    assert.equal(proPresenterAvailability().available, expected)
  }
  property(t, globalThis, 'navigator', { userAgent: 'Chrome/157' })
  property(t, globalThis, 'isSecureContext', false)
  assert.equal(proPresenterAvailability().available, false)
  property(t, globalThis, 'isSecureContext', true)
  for (const api of ['fetch', 'ReadableStream']) {
    const mock = property(t, globalThis, api, undefined)
    assert.equal(proPresenterAvailability().available, false)
    mock.mock.restore()
  }
})

let activeResponder
function fixture(t, fetcher) {
  const doc = new EventTarget(); doc.hidden = false
  property(t, globalThis, 'document', doc)
  const requests = [], streams = [], activeRequests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    // The Auto-only presentation structure GET is tracked apart from the two status streams.
    if (url === buildUrl('192.168.1.2', activePath)) {
      activeRequests.push({ url, options })
      return activeResponder ? activeResponder() : { ok: false }
    }
    requests.push({ url, options })
    if (fetcher) return fetcher(url, options)
    let stream
    const body = new ReadableStream({ start(c) { stream = c }, cancel() {} })
    streams.push(stream)
    return { ok: true, body }
  })
  const controller = new AbortController()
  let currentRead, checkRead
  let panel, settings = { host: '192.168.1.2', port: 1025 }, settingsListener
  const reports = [], panels = [], snapshots = []
  const ctx = { setCurrentSlideRead: read => { currentRead = read }, setPresentationCheck: read => { checkRead = read }, publishFollowSnapshot: value => snapshots.push(value), signal: controller.signal, settings: { read: () => settings, subscribe: fn => { settingsListener = fn; return () => { settingsListener = undefined } } }, reportStatus: (...args) => reports.push(args), log() { throw Error('No slide logging') }, setPanel: value => { panel = value; panels.push(value) } }
  const dispose = activate(ctx)
  t.after(dispose)
  return { readCurrent: signal => currentRead(signal), readCheck: signal => checkRead(signal), requests, activeRequests, streams, reports, panels, snapshots, controller, dispose, get panel() { return panel }, value: label => panel.fields.find(f => f.label === label).value,
    hide(value) { doc.hidden = value; doc.dispatchEvent(new Event('visibilitychange')) },
    settings(value) { settings = value; settingsListener() }, send(index, value) { streams[index].enqueue(bytes(JSON.stringify(value))) } }
}
test('only allowlisted GETs, no body/headers, redirect error; empty next and identity; stale retains display and dedupe survives reconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t); await flush()
  f.send(0, state('A', '', 'last slide')); f.send(1, realPresentation); await flush()
  assert.equal(f.value('Status'), 'Live'); assert.equal(f.value('Next slide'), '')
  assert.equal(f.value('Presentation'), realPresentationName)
  for (const r of f.requests) {
    assert.ok(paths.some(path => r.url === buildUrl('192.168.1.2', path)))
    assert.deepEqual(Object.keys(r.options).sort(), ['cache', 'credentials', 'method', 'redirect', 'signal'])
    assert.equal(r.options.method, 'GET'); assert.equal(r.options.redirect, 'error')
    assert.equal(r.options.credentials, 'omit'); assert.equal(r.options.cache, 'no-store')
  }
  f.streams[0].close(); await flush()
  assert.equal(f.requests[0].options.signal.aborted, true)
  assert.equal(f.value('Status'), 'Stale / Offline'); assert.equal(f.value('Current slide'), 'last slide')
  t.mock.timers.tick(999); await flush(); assert.equal(f.requests.length, 2)
  t.mock.timers.tick(1); await flush(); assert.equal(f.requests.length, 3)
  f.send(2, state('A', '', 'edited current slide')); await flush()
  assert.equal(f.value('Current slide'), 'edited current slide'); assert.equal(f.value('Status'), 'Live')
  f.send(2, state('B', 'C')); await flush(); f.send(2, state('A', 'B')); await flush()
  assert.equal(f.value('Current slide'), 'A')
  f.dispose(); assert.ok(f.requests.every(r => r.options.signal.aborted))
  t.mock.timers.tick(100000); await flush(); assert.equal(f.requests.length, 3)
})
test('network rejection retries 1/2/4/8/16/30 seconds, bounded jitter, one attempt per endpoint', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t, async () => { throw Error('network lost') }); await flush()
  let count = 2
  for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    t.mock.timers.tick(delay - 1); await flush(); assert.equal(f.requests.length, count)
    t.mock.timers.tick(1); await flush(); count += 2; assert.equal(f.requests.length, count)
  }
  for (let n = 0; n < 20; n++) {
    assert.ok(retryDelay(n, () => 0) > 0)
    assert.ok(retryDelay(n, () => 1) <= 30000)
  }
})
test('read rejection and malformed frame abort old reader and discard partial frames on recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t); await flush()
  f.streams[0].enqueue(bytes('{"current":')); f.streams[0].error(Error('read failed')); await flush()
  assert.equal(f.requests[0].options.signal.aborted, true)
  t.mock.timers.tick(1000); await flush()
  f.send(2, state('fresh')); await flush(); assert.equal(f.value('Current slide'), 'fresh')
  f.streams[2].enqueue(bytes('{"bad":}')); await flush()
  assert.equal(f.requests[2].options.signal.aborted, true)
  assert.equal(f.value('Status'), 'Stale / Offline')
  assert.equal(f.value('Current slide'), 'fresh')
})
test('hidden stops requests/readers/retries/test, visible resumes; abort/dispose prevents all later work', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t); await flush()
  f.send(0, state('A')); await flush()
  f.hide(true); await flush()
  assert.ok(f.requests.every(r => r.options.signal.aborted))
  assert.equal(f.value('Current slide'), 'A')
  t.mock.timers.tick(100000); await flush(); assert.equal(f.requests.length, 2)
  f.hide(false); await flush(); assert.equal(f.requests.length, 4)
  f.panel.actions[0].run(); await flush(); assert.equal(f.requests.length, 5)
  f.hide(true); await flush(); assert.ok(f.requests.every(r => r.options.signal.aborted))
  f.controller.abort(); f.hide(false); t.mock.timers.tick(100000); await flush()
  assert.equal(f.requests.length, 5)
})
test('connection test uses one snapshot GET, cancels it, reports result and resumes follower; wrong host gives useful hint', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t); await flush()
  f.panel.actions[0].run(); await flush()
  assert.equal(f.requests.length, 3)
  assert.ok(f.requests.slice(0, 2).every(r => r.options.signal.aborted))
  f.send(2, state()); await flush()
  assert.equal(f.value('Connection test'), 'Connected')
  assert.equal(f.requests[2].options.signal.aborted, true)
  assert.equal(f.requests.length, 5)
  f.panel.actions[0].run(); await flush()
  f.streams[5].error(Error('unreachable')); await flush()
  assert.match(f.value('Connection test'), /Cannot reach ProPresenter.*same Wi-Fi.*network setting.*local network access/)
})
test('production disabled registry has zero load/network/timer/listener/storage-write effects', async t => {
  const effects = []
  const entry = { ...registry[0], load: async () => { effects.push('load'); throw Error('disabled') } }
  t.mock.method(globalThis, 'fetch', () => { effects.push('fetch') })
  t.mock.method(globalThis, 'setTimeout', () => { effects.push('timer') })
  const host = new ExtensionHost([entry], { getItem: () => null, setItem: () => effects.push('write') })
  await host.start(); host.dispose()
  assert.deepEqual(effects, [])
  assert.equal(host.getSnapshot(entry.manifest.id).panel, undefined)
})

test('unknown response fields are ignored; every missing/wrong current/next text/notes/uuid becomes unexpected and stale without escaping to core', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t); await flush()
  const good = state('A', '', 'last good')
  good.extra = { arbitrary: ['ignored'] }; good.current.extra = { text: false }; good.next.extra = null
  f.send(0, good); f.send(1, { presentation_index: { presentation_id: { name: realPresentationName, extra: 1 }, extra: false }, extra: [] }); await flush()
  assert.equal(f.value('Status'), 'Live'); assert.equal(f.value('Current slide'), 'last good')
  const invalid = [null, [], 'wrong root', 7, {}, { current: good.current }, { next: good.next }]
  for (const side of ['current', 'next']) {
    for (const value of [null, [], 'not object', false]) invalid.push({ ...good, [side]: value })
    for (const key of ['text', 'notes', 'uuid']) {
      const missing = structuredClone(good); delete missing[side][key]; invalid.push(missing)
      for (const value of [null, 42, false, [], {}]) invalid.push({ ...good, [side]: { ...good[side], [key]: value } })
    }
  }
  let activeStream = 0
  for (const bad of invalid) {
    f.send(activeStream, bad); await flush()
    assert.equal(f.value('Status'), 'Unexpected response from ProPresenter', JSON.stringify(bad))
    assert.equal(f.value('Data state'), 'Stale')
    assert.equal(f.value('Current slide'), 'last good'); assert.equal(f.value('Next slide'), '')
    assert.deepEqual(f.reports.at(-1), ['offline', 'Unexpected response from ProPresenter'])
    assert.equal(f.requests[activeStream].options.signal.aborted, true)
    // A healthy presentation feed must not erase the primary shape failure.
    f.send(1, { presentation_index: { presentation_id: { name: realPresentationName } } }); await flush()
    assert.equal(f.value('Status'), 'Unexpected response from ProPresenter')
    t.mock.timers.tick(1000); await flush(); activeStream = f.streams.length - 1
    f.send(activeStream, { ...good, current: { ...good.current, text: 'same UUID edit delivered' } }); await flush()
    assert.equal(f.value('Status'), 'Live'); assert.equal(f.value('Data state'), 'Current')
    assert.equal(f.value('Current slide'), 'same UUID edit delivered')
    f.send(activeStream, good); await flush()
    assert.equal(f.value('Current slide'), 'last good')
  }
})

test('connection test validates all objects in a read and reports unexpected response while keeping stale text', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t); await flush()
  f.send(0, state('A', '', 'keep me')); f.send(1, { presentation_index: null }); await flush()
  f.panel.actions[0].run(); await flush()
  f.streams[2].enqueue(bytes(JSON.stringify(state()) + '\r\n' + JSON.stringify({ current: { text: 9 } }))); await flush()
  assert.equal(f.value('Connection test'), 'Unexpected response from ProPresenter')
  assert.equal(f.value('Status'), 'Unexpected response from ProPresenter')
  assert.equal(f.value('Data state'), 'Stale'); assert.equal(f.value('Current slide'), 'keep me')
  assert.equal(f.requests[2].options.signal.aborted, true)
})

test('presentation response shapes are guarded, extra fields ignored, and last good name retained on failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t); await flush()
  f.send(0, state('A')); f.send(1, { presentation_index: { presentation_id: { name: realPresentationName, ignored: [] } }, ignored: {} }); await flush()
  let activeStream = 1
  for (const bad of [null, 42, [], {}, { presentation_index: [] }, { presentation_index: {} }, { presentation_index: { presentation_id: null } }, { presentation_index: { presentation_id: { name: 7 } } }, { presentation_index: { presentation_id: {} } }, { presentation: realPresentation.presentation_index }]) {
    f.send(activeStream, bad); await flush()
    assert.equal(f.value('Status'), 'Unexpected response from ProPresenter')
    assert.equal(f.value('Presentation'), realPresentationName); assert.equal(f.value('Data state'), 'Stale')
    t.mock.timers.tick(1000); await flush(); activeStream = f.streams.length - 1
    f.send(activeStream, { presentation_index: { presentation_id: { name: realPresentationName } } }); await flush()
    assert.equal(f.value('Status'), 'Live')
  }
  f.send(activeStream, { presentation_index: null }); await flush()
  assert.equal(f.value('Presentation'), '')
})

test('real 7.13 slide_index fixture: split/chunked multi-object reads, null, old key rejected, and active recovery with status/slide unchanged', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t); await flush()
  // Existing owner-confirmed status/slide shape: current/next string text/notes/uuid.
  f.send(0, state('A', '', 'last slide')); await flush()
  f.streams[1].enqueue(bytes(realPresentationRaw.slice(0, 23))); await flush()
  assert.equal(f.value('Presentation'), '')
  f.streams[1].enqueue(bytes(realPresentationRaw.slice(23) + '\r\n' + '{"presentation_index":null}' + '\r\n' + realPresentationRaw)); await flush()
  const names = f.panels.map(panel => panel.fields.find(field => field.label === 'Presentation').value)
  assert.deepEqual(names.slice(-3), [realPresentationName, '', realPresentationName])
  assert.equal(f.value('Status'), 'Live'); assert.equal(f.value('Data state'), 'Current')
  assert.deepEqual(f.reports.at(-1), ['active', 'Live'])
  assert.equal(f.value('Current slide'), 'last slide'); assert.equal(f.value('Next slide'), '')
  f.send(1, { presentation: realPresentation.presentation_index }); await flush()
  assert.equal(f.value('Status'), 'Unexpected response from ProPresenter')
  assert.equal(f.value('Presentation'), realPresentationName); assert.equal(f.value('Data state'), 'Stale')
  t.mock.timers.tick(1000); await flush()
  f.streams[2].enqueue(bytes(realPresentationRaw)); await flush()
  assert.deepEqual(f.reports.at(-1), ['active', 'Live'])
  assert.equal(f.value('Current slide'), 'last slide')
})

test('real follower panel in host row: default off, read-only port, current/next text, connection action and disable cleanup', async t => {
  const { JSDOM } = require('jsdom')
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://dev.example/' })
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true, navigator: { userAgent: 'Chrome/157 Android', platform: 'Linux', maxTouchPoints: 5 }, isSecureContext: true })) property(t, globalThis, key, value)
  Object.defineProperty(document, 'hidden', { value: false })
  const React = require('react'), { act } = React
  const { createRoot } = require('react-dom/client')
  const { ExtensionRows } = require('../src/extensions/host/ExtensionRows.tsx')
  const streams = [], requests = [], writes = new Map()
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return { ok: true, body: new ReadableStream({ start(c) { streams.push(c) } }) }
  })
  const host = new ExtensionHost(registry, { getItem: key => writes.get(key) ?? null, setItem: (key, value) => writes.set(key, value) }, { capabilities: ['net:lan', 'ui:panel'] })
  const root = createRoot(document.getElementById('root'))
  try {
    await act(async () => { await host.start(); root.render(React.createElement(ExtensionRows, { host, rowClass: 'text-app-heading' })) })
    assert.equal(requests.length, 0); assert.equal(writes.size, 0)
    await act(async () => document.querySelector('button').click())
    assert.equal(document.querySelector('input[name="port"]').readOnly, true)
    assert.match(document.body.textContent, /current CSP permits only port 1025/)
    assert.equal(document.querySelector('input[type="checkbox"]').checked, false)
    await act(async () => {
      assert.equal(host.saveSettings('propresenter-follower', { host: '192.168.1.2', port: 1025 }), true)
      document.querySelector('input[type="checkbox"]').click()
      await flush()
    })
    await act(async () => {
      streams[0].enqueue(bytes(JSON.stringify(state('A', '', '<last slide>'))))
      streams[1].enqueue(bytes(realPresentationRaw))
      await flush()
    })
    assert.equal(host.getSnapshot('propresenter-follower').state, 'active')
    const panel = document.querySelector('[aria-label="ProPresenter follower"]')
    assert.match(panel.textContent, /Live.*192.168.1.2.*Amazing Grace \(My Chains Are Gone\).*<last slide>/)
    assert.equal(panel.querySelector('last'), null, 'slide text is rendered as text')
    assert.ok([...panel.querySelectorAll('div')].some(el => el.textContent === 'Next slide'))
    assert.equal(panel.querySelector('button').textContent, 'Test connection')
    assert.ok([...writes.values()].every(value => !value.includes('<last slide>') && !value.includes(realPresentationName)))
    await act(async () => document.querySelector('input[type="checkbox"]').click())
    assert.equal(document.querySelector('[aria-label="ProPresenter follower"]'), null)
    assert.ok(requests.every(r => r.options.signal.aborted))
    assert.equal(JSON.parse([...writes.values()][0]).enabled, false)
  } finally {
    await act(async () => { host.dispose(); root.unmount() })
    dom.window.close()
  }
})


test('assisted snapshot retains validated identity/index and current only; edits, blank, disconnect and schema failures never stay live', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); t.mock.method(Math, 'random', () => 0.5)
  const f = fixture(t); await flush()
  f.send(0, state('A', 'B', 'Synthetic morning light')); await flush()
  assert.equal(f.snapshots.at(-1).live, false)
  f.send(1, realPresentation); await flush()
  assert.deepEqual(f.snapshots.at(-1), { live: true, identityRevision: 1,
    presentation: { uuid: realPresentation.presentation_index.presentation_id.uuid, title: realPresentationName, slideIndex: 0 },
    current: { uuid: 'A', text: 'Synthetic morning light' } })
  assert.equal(JSON.stringify(f.snapshots).includes('notes'), false)
  assert.equal(JSON.stringify(f.snapshots).includes('next'), false)
  f.send(0, state('A', 'C', 'Changed same UUID')); await flush()
  assert.equal(f.snapshots.at(-1).current.text, 'Changed same UUID')
  f.send(0, state('A', '', '')); await flush()
  assert.equal(f.snapshots.at(-1).current.text, '')
  f.streams[0].close(); await flush()
  assert.equal(f.snapshots.at(-1).live, false)
  t.mock.timers.tick(1000); await flush()
  f.send(2, state('A', '', 'Synthetic morning light')); await flush()
  assert.equal(f.snapshots.at(-1).live, false, 'recovery needs fresh identity as well')
  f.send(1, realPresentation); await flush()
  assert.equal(f.snapshots.at(-1).live, true)
  for (const [key, value] of [['uuid', 'bad'], ['index', -1], ['index', 0.5], ['index', '0']]) {
    const bad = structuredClone(realPresentation); bad.presentation_index.presentation_id[key] = value
    f.send(1, bad); await flush(); assert.equal(f.snapshots.at(-1).live, false)
  }
  const bad = structuredClone(realPresentation); bad.presentation_index.index = -1
  f.send(1, bad); await flush(); assert.equal(f.snapshots.at(-1).presentation, null)
  f.send(1, { presentation_index: null }); await flush()
  assert.equal(f.snapshots.at(-1).live, false)
  f.hide(true); assert.equal(f.snapshots.at(-1).live, false)
})


test('automatic lyric read is bounded GET-only, validates fresh identity and cancels obsolete content', async t => {
  const f = fixture(t); await flush()
  f.send(0, state('old')); f.send(1, realPresentation); await flush()
  const first = new AbortController(), read = f.readCurrent(first.signal); await flush()
  assert.equal(f.requests.length, 3)
  assert.equal(f.requests[2].url, buildUrl('192.168.1.2', paths[0]))
  assert.equal(f.requests[2].options.method, 'GET')
  assert.equal(f.requests[2].options.credentials, 'omit')
  assert.equal(f.requests[2].options.cache, 'no-store')
  f.send(2, state('fresh', 'next')); await read
  assert.equal(f.snapshots.at(-1).current.uuid, 'fresh')
  assert.equal(f.snapshots.at(-1).currentReadIdentityRevision, 1)
  assert.equal(f.snapshots.at(-1).currentReadSequence, 1)
  assert.ok(f.requests[2].options.signal.aborted)
  const obsolete = f.readCurrent(new AbortController().signal); await flush()
  f.send(1, { presentation_index: { index: 1, presentation_id: { uuid: '11111111-1111-4111-8111-111111111111', name: 'Other', index: 0 } } }); await flush()
  f.send(3, state('obsolete')); await obsolete
  assert.equal(f.snapshots.at(-1).currentReadIdentityRevision, undefined)
  assert.equal(f.snapshots.at(-1).currentReadSequence, 1)
  const raced = f.readCurrent(new AbortController().signal); await flush()
  f.send(0, state('new-stream')); await flush(); f.send(4, state('old-response')); await raced
  assert.equal(f.snapshots.at(-1).current.uuid, 'new-stream')
  assert.equal(f.snapshots.at(-1).currentReadIdentityRevision, undefined)
  const cancel = new AbortController(), canceled = f.readCurrent(cancel.signal); await flush()
  cancel.abort(); f.send(5, state('canceled')); await canceled
  assert.equal(f.snapshots.at(-1).current.uuid, 'new-stream')
  assert.ok(f.requests[5].options.signal.aborted)
  const last = f.readCurrent(new AbortController().signal); await flush(); f.hide(true); await last
  assert.equal(f.snapshots.at(-1).live, false)
  assert.equal(f.snapshots.at(-1).currentReadIdentityRevision, undefined)
})

test('owner-observed unknown slide index remains null while healthy presentation/current content remain available', async t => {
  const f = fixture(t); await flush()
  const unknown = structuredClone(realPresentation); unknown.presentation_index.index = 0xffffffff
  f.send(0, state('current', 'next', 'Synthetic words')); f.send(1, unknown); await flush()
  assert.equal(f.snapshots.at(-1).live, true)
  assert.equal(f.snapshots.at(-1).presentation.slideIndex, null)
  assert.equal(f.snapshots.at(-1).current.uuid, 'current')
})

test('Auto read fetches the active presentation structure once per identity, GET-only, and publishes only names and slide text', async t => {
  const uuid = realPresentation.presentation_index.presentation_id.uuid
  activeResponder = () => ({ ok: true, text: async () => JSON.stringify({ presentation: { id: { uuid }, groups: [{ name: 'Intro', slides: [{ enabled: true, text: 'one', notes: 'private' }] }] } }) })
  t.after(() => { activeResponder = undefined })
  const f = fixture(t); await flush()
  f.send(0, state('one')); f.send(1, realPresentation); await flush()
  assert.equal(f.activeRequests.length, 0)
  const read = f.readCurrent(new AbortController().signal); await flush()
  f.send(2, state('one', 'next')); await read; await flush()
  assert.equal(f.activeRequests.length, 1)
  assert.deepEqual(Object.keys(f.activeRequests[0].options).sort(), ['cache', 'credentials', 'method', 'redirect', 'signal'])
  assert.equal(f.activeRequests[0].options.method, 'GET')
  assert.deepEqual(f.snapshots.at(-1).structure, { presentationUuid: uuid, groups: [{ name: 'Intro', slides: ['one'] }] })
  const second = f.readCurrent(new AbortController().signal); await flush()
  f.send(3, state('one', 'next')); await second
  assert.equal(f.activeRequests.length, 1)
})

test('manual presentation check is one GET, keeps enabled flags and title, and fails neutral', async t => {
  const uuid = realPresentation.presentation_index.presentation_id.uuid
  const body = { presentation: { id: { uuid, name: 'Song' }, groups: [{ name: 'Intro', color: {}, slides: [{ enabled: true, text: '', notes: 'private', label: 'x' }] },
    { name: 'Verse 1', slides: [{ enabled: false, text: 'one' }, { text: 'two' }] }] } }
  activeResponder = () => ({ ok: true, text: async () => JSON.stringify(body) })
  t.after(() => { activeResponder = undefined })
  const f = fixture(t); await flush()
  assert.equal(f.activeRequests.length, 0)
  assert.deepEqual(await f.readCheck(new AbortController().signal), { presentationUuid: uuid, title: 'Song', groups: [
    { name: 'Intro', slides: [{ text: '', enabled: true }] }, { name: 'Verse 1', slides: [{ text: 'one', enabled: false }, { text: 'two', enabled: true }] }] })
  assert.equal(f.activeRequests.length, 1)
  assert.equal(f.activeRequests[0].options.method, 'GET')
  activeResponder = () => ({ ok: true, text: async () => '{"presentation":{"groups":[{"name":3}]}}' })
  assert.equal(await f.readCheck(new AbortController().signal), null)
  activeResponder = () => ({ ok: false })
  assert.equal(await f.readCheck(new AbortController().signal), null)
  const stopped = new AbortController(); stopped.abort()
  assert.equal(await f.readCheck(stopped.signal), null)
})
