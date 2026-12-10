const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    filename
  )
}

const { getSectionTagContext, applySectionTag, matchSectionTags } = require('../src/utils/sectionTagSuggest.ts')

test('740: [CH suggests Chorus variants, case-insensitive', () => {
  const ctx = getSectionTagContext('[CH', 3)
  assert.deepEqual(ctx.matches, ['Chorus'])
  assert.equal(ctx.start, 0)
  assert.deepEqual(matchSectionTags('pre'), ['Pre-Chorus'])
  assert.deepEqual(matchSectionTags('prec'), ['Pre-Chorus'])
})

test('740: bare [ offers every section; mid-line chord brackets offer nothing', () => {
  assert.ok(getSectionTagContext('Intro\n[', 7).matches.length > 10)
  assert.equal(getSectionTagContext('When the [', 10), null)
  assert.equal(getSectionTagContext('[G] When the [A', 15), null)
  assert.equal(getSectionTagContext('[Zzz', 4), null)
})

test('740: apply completes the tag and swallows an existing ]', () => {
  const text = 'a\n[CH]\nlyrics'
  const ctx = getSectionTagContext(text, 5)
  const result = applySectionTag(text, ctx, 'Chorus')
  assert.equal(result.text, 'a\n[Chorus]\nlyrics')
  assert.equal(result.caret, 10)
  const plain = applySectionTag('[Ver', getSectionTagContext('[Ver', 4), 'Verse 1')
  assert.equal(plain.text, '[Verse 1]')
})

test('740: exact match already closed shows nothing', () => {
  assert.equal(getSectionTagContext('[Coda]', 5), null)
})

test('740: inside {meta: arrangement ...} suggests the song sections, plain labels', () => {
  const doc = '{meta: arrangment [Chorus\n[Verse 1]\nx\n\n[Chorus]\ny\n\n[Verse 2]\nz\n\n[Chorus]\nw\n'
  const caret = doc.indexOf('\n')
  const ctx = getSectionTagContext(doc, caret)
  assert.equal(ctx.kind, 'arrangement')
  assert.deepEqual(ctx.matches, ['Chorus#1', 'Chorus#2'])
  const next = applySectionTag(doc, ctx, 'Chorus#2')
  assert.equal(next.text.split('\n')[0], '{meta: arrangment Chorus#2')

  const list = '{meta: arrangement Verse 1, V'
  const ctx2 = getSectionTagContext(list, list.length, '[Verse 1]\n[Verse 2]\n[Chorus]\n')
  assert.deepEqual(ctx2.matches, ['Verse 1', 'Verse 2'])
  assert.equal(applySectionTag(list, ctx2, 'Verse 2').text, '{meta: arrangement Verse 1, Verse 2')
  assert.equal(getSectionTagContext('{meta: arrangement ', 19, '[Intro]\n').matches[0], 'Intro')
  assert.equal(getSectionTagContext('{key: G', 7), null)
})
