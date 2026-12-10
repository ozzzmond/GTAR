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
