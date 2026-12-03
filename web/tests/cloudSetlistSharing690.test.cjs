const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    filename
  )
}

const web = path.resolve(__dirname, '..')
const read = rel => fs.readFileSync(path.join(web, rel), 'utf8')
const shares = require('../src/utils/cloudStorage/shares.ts')
const sharing = require('../src/utils/cloudSharing.ts')
const { generateRecoveryCode } = require('../src/utils/cloudStorage/vault.ts')
const { handleCloudBackup, MAX_SHARE_REVISIONS } = require('../workers/cloudBackupWorker.ts')
const { onRequest } = require('../functions/cloudbackup-api/[[path]].ts')
const { sanitizeSetlistForShare } = require('../src/utils/sharedSetlist.ts')

const DEV = 'https://dev.gtar-web.pages.dev'

/** In-memory R2 with etags and onlyIf.etagMatches, like the real binding. */
function memoryBucket() {
  const objects = new Map()
  let version = 0
  return {
    objects,
    async put(key, value, options = {}) {
      const existing = objects.get(key)
      if (options.onlyIf?.etagMatches && existing?.etag !== options.onlyIf.etagMatches) return null
      const data = typeof value === 'string' ? new TextEncoder().encode(value).buffer : value.slice(0)
      const object = { key, data, size: data.byteLength, uploaded: new Date(), etag: `e${++version}` }
      objects.set(key, object)
      return object
    },
    async get(key) {
      const o = objects.get(key)
      return o ? { ...o, arrayBuffer: async () => o.data.slice(0) } : null
    },
    async list({ prefix }) { return { objects: [...objects.values()].filter(o => o.key.startsWith(prefix)), truncated: false } },
    async delete(keys) { for (const k of [].concat(keys)) objects.delete(k) },
  }
}
const envWith = bucket => ({ CLOUDBACKUP_MODE: 'enabled', CLOUDBACKUP_ORIGIN: DEV, CLOUDBACKUP_BUCKET: bucket })
/** The browser path: client fetch -> Pages function -> Worker -> bucket. */
const gatewayFetch = bucket => async (url, init = {}) => {
  const request = new Request(`${DEV}${url}`, { ...init, headers: { Origin: DEV, ...(init.headers || {}) } })
  return onRequest({ request, env: { CLOUDBACKUP_WORKER: { fetch: r => handleCloudBackup(r, envWith(bucket)) } } })
}

const library = [
  { id: 's1', title: 'Amazing Grace', artist: 'Newton', key: 'G', rawContent: '{title: Amazing Grace}\n[G]Amazing grace' },
  { id: 's2', title: 'How Great', artist: 'Tomlin', key: 'C', rawContent: '{title: How Great}\n[C]The splendor' },
  { id: 's3', title: 'Private Song', artist: 'Me', key: 'D', rawContent: 'not in the setlist' },
]
const setlist = songs => ({ id: 'set-1', name: 'Sunday', createdAt: 0, songs: songs.map((id, position) => ({ entryId: `e${position}`, position, id, title: library.find(s => s.id === id).title })) })
const payloadFor = (ids, songs = library) => sanitizeSetlistForShare(setlist(ids), songs)

async function publish(api, keys, base, payload) {
  return api.publish(keys, base, await shares.shareContentHash(keys.writeToken, payload), await shares.sealSharedSetlist(keys.id, keys.readKey, payload))
}

test('#690 share keys: stable per code and setlist, separate per setlist and generation', async () => {
  const code = generateRecoveryCode()
  const a = await shares.deriveShareKeys(code, 'set-1')
  const again = await shares.deriveShareKeys(code.toLowerCase(), 'set-1')
  assert.deepEqual(again, a, 'same link on every device with the code')
  assert.match(a.id, /^[0-9a-f]{32}$/)
  assert.match(a.writeToken, /^[0-9a-f]{64}$/)
  assert.equal(a.readKey.length, 32)
  assert.notEqual((await shares.deriveShareKeys(code, 'set-2')).id, a.id)
  assert.notEqual((await shares.deriveShareKeys(code, 'set-1', 1)).id, a.id)
  assert.notEqual((await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')).id, a.id)
  await assert.rejects(shares.deriveShareKeys('nope', 'set-1'), /INVALID_RECOVERY_CODE/)
})

test('#690 link carries the read key only in the fragment', async () => {
  const keys = await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')
  const link = shares.buildShareLink(DEV, keys.id, keys.readKey)
  const url = new URL(link)
  assert.equal(url.search, `?cloudSetlist=${keys.id}`)
  assert.ok(!url.search.includes(shares.toBase64Url(keys.readKey)))
  assert.ok(!link.includes(keys.writeToken), 'recipients never get the write token')
  assert.deepEqual(shares.parseShareLink(link), { id: keys.id, readKey: keys.readKey })
  assert.equal(shares.parseShareLink(`${DEV}/?cloudSetlist=${keys.id}`), null)
  assert.equal(shares.parseShareLink(`${DEV}/?cloudSetlist=xyz#k=${shares.toBase64Url(keys.readKey)}`), null)
  assert.equal(shares.parseShareLink(`${DEV}/?cloudSetlist=${keys.id}#k=abc`), null)
})

test('#690 sealed setlist: only songs in the setlist, round-trips, rejects tampering and the wrong key or id', async () => {
  const keys = await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')
  const payload = payloadFor(['s1', 's2'])
  assert.deepEqual(payload.songs.map(s => s.title), ['Amazing Grace', 'How Great'])
  const sealed = await shares.sealSharedSetlist(keys.id, keys.readKey, payload)
  const text = Buffer.from(sealed).toString('utf8')
  assert.ok(!text.includes('Amazing') && !text.includes('Private Song'), 'ciphertext only, no full-library disclosure')
  assert.deepEqual(await shares.openSharedSetlist(keys.id, keys.readKey, sealed), payload)
  const tampered = sealed.slice(); tampered[tampered.length - 1] ^= 1
  await assert.rejects(shares.openSharedSetlist(keys.id, keys.readKey, tampered), /INTEGRITY_CHECK_FAILED/)
  const other = await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')
  await assert.rejects(shares.openSharedSetlist(keys.id, other.readKey, sealed), /INTEGRITY_CHECK_FAILED/)
  await assert.rejects(shares.openSharedSetlist(other.id, keys.readKey, sealed), /INTEGRITY_CHECK_FAILED/, 'bound to its share id')
})

test('#690 content hash ignores publish time and changes with content', async () => {
  const keys = await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')
  const a = payloadFor(['s1', 's2'])
  const later = { ...a, createdAt: '2030-01-01T00:00:00.000Z' }
  assert.equal(await shares.shareContentHash(keys.writeToken, a), await shares.shareContentHash(keys.writeToken, later))
  assert.notEqual(await shares.shareContentHash(keys.writeToken, a), await shares.shareContentHash(keys.writeToken, payloadFor(['s2', 's1'])))
})

test('#690 publish, unchanged, update, history, recipient read, conflict and authorization', async () => {
  const bucket = memoryBucket()
  const api = shares.createShareApi(gatewayFetch(bucket))
  const code = generateRecoveryCode()
  const keys = await shares.deriveShareKeys(code, 'set-1')
  assert.equal(await api.meta(keys.id), null)

  assert.deepEqual(await publish(api, keys, 0, payloadFor(['s1'])), { revision: 1, unchanged: false })
  // Same content again: no new revision.
  assert.deepEqual(await publish(api, keys, 1, { ...payloadFor(['s1']), createdAt: 'x' }), { revision: 1, unchanged: true })
  assert.deepEqual(await publish(api, keys, 1, payloadFor(['s1', 's2'])), { revision: 2, unchanged: false })

  const meta = await api.meta(keys.id)
  assert.equal(meta.latest, 2)
  assert.deepEqual(meta.revisions.map(r => r.n), [2, 1])
  assert.equal(JSON.stringify(meta).includes('tokenHash'), false, 'token hash stays private')

  // A recipient: no token, no recovery code, only the link.
  const link = shares.parseShareLink(shares.buildShareLink(DEV, keys.id, keys.readKey))
  const latest = await api.download(link.id, 'latest')
  assert.equal(latest.revision, 2)
  assert.equal((await shares.openSharedSetlist(link.id, link.readKey, latest.data)).songs.length, 2)
  const first = await api.download(link.id, 1)
  assert.equal((await shares.openSharedSetlist(link.id, link.readKey, first.data)).songs.length, 1, 'published revisions are immutable')

  // Another device published revision 2 after this one saw revision 1: refused, nothing stored.
  const before = bucket.objects.size
  await assert.rejects(publish(api, keys, 1, payloadFor(['s2'])), err => err instanceof shares.ShareConflictError && err.latest === 2)
  assert.equal(bucket.objects.size, before)
  assert.equal((await publish(api, keys, 2, payloadFor(['s2']))).revision, 3, 'explicit publish over the latest')

  // Someone with only the read link cannot publish or revoke.
  const forged = { ...keys, writeToken: 'f'.repeat(64) }
  await assert.rejects(publish(api, forged, 3, payloadFor(['s1'])), /DENIED/)
  await assert.rejects(api.revoke(forged), /DENIED/)
  assert.equal((await api.meta(keys.id)).latest, 3)
})

test('#690 the meta write is the commit point: a lost race stores nothing', async () => {
  const bucket = memoryBucket()
  const keys = await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')
  const api = shares.createShareApi(gatewayFetch(bucket))
  await publish(api, keys, 0, payloadFor(['s1']))
  // Simulate another publish landing between this request's read and its commit.
  const realPut = bucket.put.bind(bucket)
  let raced = false
  bucket.put = async (key, value, options) => {
    if (key.endsWith('/meta') && options?.onlyIf && !raced) {
      raced = true
      const meta = await bucket.get(key)
      await realPut(key, new Uint8Array(await meta.arrayBuffer()))
    }
    return realPut(key, value, options)
  }
  await assert.rejects(publish(api, keys, 1, payloadFor(['s1', 's2'])), err => err.code === 'CONFLICT')
  assert.equal([...bucket.objects.keys()].filter(k => k.includes('/r/')).length, 1, 'the losing revision object was removed')
})

test('#690 revoke turns the link off for everyone and deletes the revisions; next publish uses a new link', async () => {
  const bucket = memoryBucket()
  const api = shares.createShareApi(gatewayFetch(bucket))
  const code = generateRecoveryCode()
  const keys = await shares.deriveShareKeys(code, 'set-1')
  await publish(api, keys, 0, payloadFor(['s1']))
  await api.revoke(keys)
  await assert.rejects(api.meta(keys.id), /REVOKED/)
  await assert.rejects(api.download(keys.id, 'latest'), /REVOKED/)
  await assert.rejects(publish(api, keys, 1, payloadFor(['s1'])), /REVOKED/, 'a revoked link never comes back')
  assert.deepEqual([...bucket.objects.keys()].filter(k => k.includes('/r/')), [])
  const resolved = await shares.resolveShare(api, code, 'set-1')
  assert.equal(resolved.generation, 1)
  assert.equal(resolved.meta, null)
  assert.notEqual(resolved.keys.id, keys.id)
})

test('#690 revision history is capped and the oldest encrypted revisions are deleted', async () => {
  const bucket = memoryBucket()
  const api = shares.createShareApi(gatewayFetch(bucket))
  const keys = await shares.deriveShareKeys(generateRecoveryCode(), 'set-1')
  for (let n = 0; n < MAX_SHARE_REVISIONS + 2; n++) {
    await publish(api, keys, n, { ...payloadFor(['s1']), name: `Sunday ${n}` })
  }
  const meta = await api.meta(keys.id)
  assert.equal(meta.latest, MAX_SHARE_REVISIONS + 2)
  assert.equal(meta.revisions.length, MAX_SHARE_REVISIONS)
  assert.equal([...bucket.objects.keys()].filter(k => k.includes('/r/')).length, MAX_SHARE_REVISIONS)
  await assert.rejects(api.download(keys.id, 1), /NOT_FOUND/)
})

test('#690 shares stay unavailable where the binding is absent', async () => {
  const res = await onRequest({ request: new Request(`${DEV}/cloudbackup-api/shares/${'a'.repeat(32)}`), env: {} })
  assert.equal(res.status, 503)
  const api = shares.createShareApi(async (url, init) => onRequest({ request: new Request(`${DEV}${url}`, init), env: {} }))
  await assert.rejects(api.download('a'.repeat(32), 'latest'), /DISABLED/)
})

test('#690 update preview: added, removed, key and chart changes, order', async () => {
  const before = await shares.songFingerprints(payloadFor(['s1', 's2']))
  assert.deepEqual(shares.compareFingerprints(before, before), { added: [], removed: [], changed: [], keyChanged: [], reordered: false })
  const changedSongs = library.map(s => s.id === 's1' ? { ...s, key: 'A', rawContent: s.rawContent + '\nverse 2' } : s)
  const after = await shares.songFingerprints(payloadFor(['s3', 's1'], changedSongs))
  assert.deepEqual(shares.compareFingerprints(before, after), {
    added: ['Private Song'], removed: ['How Great'], changed: ['Amazing Grace'], keyChanged: ['Amazing Grace (G → A)'], reordered: false,
  })
  assert.equal(shares.compareFingerprints(before, await shares.songFingerprints(payloadFor(['s2', 's1']))).reordered, true)
})

test('#690 this device remembers shares without touching the library or settings backup', () => {
  const data = {}
  const store = { getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v) } }
  sharing.savePublishedShare('set-1', { generation: 0, revision: 2 }, store)
  assert.deepEqual(sharing.readPublishedShares(store), { 'set-1': { generation: 0, revision: 2 } })
  sharing.saveFollowedShare({ id: 'a'.repeat(32), key: 'k', name: 'Sunday' }, store)
  sharing.saveFollowedShare({ id: 'a'.repeat(32), key: 'k', importedRevision: 3, fingerprints: [] }, store)
  const [followed] = sharing.readFollowedShares(store)
  assert.equal(followed.name, 'Sunday')
  assert.equal(followed.importedRevision, 3)
  sharing.forgetFollowedShare('a'.repeat(32), store)
  assert.deepEqual(sharing.readFollowedShares(store), [])
  assert.deepEqual(Object.keys(data).sort(), [sharing.CLOUD_SHARES_FOLLOWED_KEY, sharing.CLOUD_SHARES_PUBLISHED_KEY].sort())
  const { backupSettingsStorageKeys } = require('../src/utils/backupSettings.ts')
  for (const key of [sharing.CLOUD_SHARES_FOLLOWED_KEY, sharing.CLOUD_SHARES_PUBLISHED_KEY]) assert.ok(!backupSettingsStorageKeys().includes(key), key)
})

test('#690 guards: sharing code is lazy, link opening is build-gated, existing share link untouched', () => {
  const offenders = []
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { walk(p); continue }
    if (!/\.tsx?$/.test(e.name) || p.includes(`${path.sep}cloudStorage${path.sep}`)) continue
    const text = fs.readFileSync(p, 'utf8')
    if (/^import (?!type )[^\n]*cloudStorage\/shares'/m.test(text)) offenders.push(p)
    if (/^import [^\n]*'\.\/CloudSetlistSharing'/m.test(text)) offenders.push(p)
  } }
  walk(path.join(web, 'src'))
  assert.deepEqual(offenders, [])
  assert.match(read('src/components/CloudBackupDialog.tsx'), /const CloudSetlistSharing = React\.lazy\(\(\) => import\('\.\/CloudSetlistSharing'\)\)/)
  const hook = read('src/utils/useCloudShareLinks.ts')
  assert.match(hook, /if \(!cloudBackupBuildEnabled\) return\n/)
  assert.match(hook, /import\('\.\/cloudStorage\/shares'\)/)
  const app = read('src/App.tsx')
  assert.match(app, /urlParams\.get\('share'\)/, 'existing ?share= link still handled')
  assert.match(app, /fetch\(`\/api\/setlist\/share/, 'existing share endpoint unchanged')
  assert.match(read('functions/cloudbackup-api/[[path]].ts'), /'X-GTAR-Share-Token'/)
})
