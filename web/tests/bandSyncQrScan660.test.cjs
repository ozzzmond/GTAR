const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const QRCode = require('qrcode')
const { JSDOM } = require('jsdom')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8').replace(/import\.meta\.env/g, '({ DEV: false })'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText, filename)
}

const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { ExtensionHost } = require('../src/extensions/host/ExtensionHost.ts')
const { ExtensionRows } = require('../src/extensions/host/ExtensionRows.tsx')
const { registry } = require('../src/extensions/registry.ts')

const origin = 'https://gtar.test'
const caps = ['net:https', 'ui:panel', 'events:song', 'events:transpose', 'events:section', 'events:setlist']

function pixels(value) {
  const qr = QRCode.create(value), scale = 4, margin = 4
  const width = (qr.modules.size + margin * 2) * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const row = Math.floor(y / scale) - margin, col = Math.floor(x / scale) - margin
      if (row >= 0 && col >= 0 && row < qr.modules.size && col < qr.modules.size && qr.modules.get(row, col)) {
        const i = (y * width + x) * 4
        data[i] = data[i + 1] = data[i + 2] = 0
      }
    }
  }
  return { data, width, height: width }
}

async function setup(options = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: origin + '/', pretendToBeVisual: true })
  const keys = ['window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'HTMLElement',
    'HTMLInputElement', 'HTMLSelectElement', 'Node', 'CustomEvent', 'Event', 'Image', 'ResizeObserver',
    'requestAnimationFrame', 'cancelAnimationFrame', 'isSecureContext', 'WebSocket', 'fetch', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  const createUrl = URL.createObjectURL, revokeUrl = URL.revokeObjectURL
  URL.createObjectURL = () => 'blob:band-sync-test'
  URL.revokeObjectURL = () => {}

  const sockets = [], calls = []
  let data = pixels(`${origin}/#bandsync=ABCDEFGH`), image = null, stopped = 0

  class Socket {
    readyState = 0; sent = []; closed = false
    constructor(url, protocols) { this.url = url; this.protocols = protocols; sockets.push(this) }
    send(value) { this.sent.push(JSON.parse(value)) }
    close() { this.closed = true }
    open() { this.readyState = 1; this.onopen?.() }
  }

  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    location: dom.window.location, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage,
    HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement, Node: dom.window.Node,
    CustomEvent: dom.window.CustomEvent, Event: dom.window.Event,
    ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    requestAnimationFrame: cb => setTimeout(() => cb(Date.now()), 16),
    cancelAnimationFrame: id => clearTimeout(id),
    isSecureContext: true, WebSocket: Socket, IS_REACT_ACT_ENVIRONMENT: true,
    Image: class { naturalWidth = 400; naturalHeight = 400; constructor() { image = this } set src(v) { this.url = v } },
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) })
      if (options.fetch) return options.fetch(url, init)
      return Response.json({ roomCode: JSON.parse(init.body).roomCode || 'ABCDEFGH', ticket: 'b'.repeat(64), expiresAt: Date.now() + 15000 })
    },
  })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })

  dom.window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, getImageData: () => data })
  dom.window.HTMLMediaElement.prototype.play = async () => {}
  Object.defineProperty(dom.window.HTMLVideoElement.prototype, 'videoWidth', { get: () => 400 })
  Object.defineProperty(dom.window.HTMLVideoElement.prototype, 'videoHeight', { get: () => 400 })

  const host = new ExtensionHost(registry, localStorage, { capabilities: caps })
  localStorage.setItem('gtar_ext_band-sync_v1', JSON.stringify({ enabled: true, settings: {} }))
  await host.start()

  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(ExtensionRows, { host, rowClass: 'p-2' })))
  const click = async el => { assert.ok(el); await act(async () => el.click()) }
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text)
  await click(document.querySelector('[data-testid="extension-band-sync-expand"]'))

  return {
    host, root, dom, sockets, calls, click, button,
    setQr: value => { data = pixels(value) },
    getImage: () => image,
    getStopped: () => stopped,
    makeStream: () => ({ getTracks: () => [{ stop() { stopped++ } }] }),
    cleanup: async () => {
      await act(async () => { host.dispose(); root.unmount() })
      dom.window.close()
      URL.createObjectURL = createUrl; URL.revokeObjectURL = revokeUrl
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete globalThis[key]
      }
    },
  }
}

test('Band Sync QR: camera errors, cancellation, payload validation and unmount cleanup', async () => {
  const ctx = await setup()
  try {
    assert.ok(ctx.button('Scan QR Code'))
    assert.ok(ctx.button('Join with code'))
    assert.equal(document.querySelector('video'), null, 'camera does not start before user action')

    // 1. Unavailable camera
    await ctx.click(ctx.button('Scan QR Code'))
    assert.match(document.body.textContent, /Camera unavailable on this browser/)
    assert.equal(ctx.calls.length, 0)

    // 2. Permission denied
    const nativeException = globalThis.DOMException
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => { throw new ctx.dom.window.DOMException('denied', 'NotAllowedError') } },
    })
    globalThis.DOMException = ctx.dom.window.DOMException
    await ctx.click(ctx.button('Scan QR Code'))
    globalThis.DOMException = nativeException
    assert.match(document.body.textContent, /Camera permission denied/)

    // 3. Cancellation releases late-resolving stream
    let resolveMedia
    navigator.mediaDevices.getUserMedia = () => new Promise(r => { resolveMedia = r })
    await ctx.click(ctx.button('Scan QR Code'))
    await ctx.click(ctx.button('Cancel scan'))
    await act(async () => resolveMedia(ctx.makeStream()))
    assert.equal(ctx.getStopped(), 1)
    assert.match(document.body.textContent, /Scan cancelled/)
    assert.equal(ctx.calls.length, 0)

    // 4. Rejects cross-origin, non-Band-Sync, and malformed QR payloads without network calls
    navigator.mediaDevices.getUserMedia = async () => ctx.makeStream()
    for (const bad of ['https://evil.test/#bandsync=ABCDEFGH', `${origin}/?share=a1b2c3d4e5f60718`, `${origin}/#bandsync=abcdefgh`, 'not-a-url']) {
      ctx.setQr(bad)
      await ctx.click(ctx.button('Scan QR Code'))
      assert.match(document.body.textContent, /This is not a Band Sync QR from this GTAR site/)
      assert.equal(ctx.calls.length, 0)
    }
    assert.equal(ctx.getStopped(), 5)

    // 5. Unmount / dialog close stops active camera
    navigator.mediaDevices.getUserMedia = async () => ctx.makeStream()
    ctx.setQr('not-a-band-sync-qr')
    // Keep camera open by returning empty pixels on first scan, then close dialog
    const origGetContext = ctx.dom.window.HTMLCanvasElement.prototype.getContext
    ctx.dom.window.HTMLCanvasElement.prototype.getContext = () => ({
      drawImage() {},
      getImageData: () => ({ data: new Uint8ClampedArray(400 * 400 * 4).fill(255), width: 400, height: 400 }),
    })
    await ctx.click(ctx.button('Scan QR Code'))
    assert.ok(document.querySelector('video'))
    const beforeClose = ctx.getStopped()
    await ctx.click(document.querySelector('[data-testid="extension-band-sync-panel"] button[aria-label^="Close"]'))
    assert.equal(ctx.getStopped(), beforeClose + 1)
    ctx.dom.window.HTMLCanvasElement.prototype.getContext = origGetContext
  } finally {
    await ctx.cleanup()
  }
})

test('Band Sync QR: valid scan routes through join flow once, stops camera, and preserves manual join', async () => {
  const ctx = await setup()
  try {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ctx.makeStream() },
    })
    ctx.setQr(`${origin}/#bandsync=WXYZ2345`)
    await ctx.click(ctx.button('Scan QR Code'))
    await act(async () => ctx.sockets[0].open())

    assert.equal(ctx.calls.length, 1)
    assert.equal(ctx.calls[0].url, '/bandsync-api/join')
    assert.equal(ctx.calls[0].body.roomCode, 'WXYZ2345')
    assert.equal(ctx.getStopped(), 1, 'camera stops on successful scan')
    assert.equal(document.querySelector('video'), null)
    assert.equal(ctx.button('Scan QR Code'), undefined, 'scanner unmounts once joined')
    assert.ok(ctx.button('Leave room'))

    // Leave room and verify manual join still works
    await ctx.click(ctx.button('Leave room'))
    assert.ok(ctx.button('Scan QR Code'))
    const input = document.querySelector('input[aria-label="Room code"]')
    assert.ok(input)
    const props = input[Object.keys(input).find(k => k.startsWith('__reactProps'))]
    await act(async () => props.onChange({ target: { value: 'mnkp-6789' } }))
    await ctx.click(ctx.button('Join with code'))
    assert.equal(ctx.calls.length, 2)
    assert.equal(ctx.calls[1].body.roomCode, 'MNKP6789')
  } finally {
    await ctx.cleanup()
  }
})

test('Band Sync QR: expired/ended room fails gracefully and photo upload fallback works', async () => {
  const ctx = await setup({
    fetch: async () => new Response('gone', { status: 404 }),
  })
  try {
    ctx.setQr(`${origin}/#bandsync=QRST9876`)
    const file = document.querySelector('input[type=file]')
    const props = file[Object.keys(file).find(k => k.startsWith('__reactProps'))]
    await act(async () => props.onChange({ target: { files: [{ type: 'image/png', size: 100 }], value: '' } }))
    await act(async () => ctx.getImage().onload())

    assert.equal(ctx.calls.length, 1)
    assert.equal(ctx.calls[0].body.roomCode, 'QRST9876')
    assert.match(document.body.textContent, /Room not found or ended/)
    await ctx.click(ctx.button('Leave room'))
    assert.ok(ctx.button('Scan QR Code'))
  } finally {
    await ctx.cleanup()
  }
})
