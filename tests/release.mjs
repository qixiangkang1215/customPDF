import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextVersion, publicationSql, releaseNotes } from '../scripts/release.mjs'
import { downloadUrl, releaseInfo } from '../electron/updates.cjs'
import { installPortable } from '../electron/portable.cjs'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('each release increments the patch number within Windows limits', () => {
  assert.equal(nextVersion('1.0.0'), '1.0.1')
  assert.equal(nextVersion(nextVersion('1.0.9')), '1.0.11')
  for (const invalid of ['v1.0', '1.0.1-beta', '1.0.65535']) {
    assert.throws(() => nextVersion(invalid))
  }
})

test('release notes accept multiple entries and reject empty or oversized content', () => {
  assert.equal(
    releaseNotes(['--notes', ' 新增功能 ', '--notes', '问题修复\n新增功能']),
    '新增功能\n问题修复',
  )
  for (const args of [['--notes'], ['--notes', ' '], ['--notes', '文'.repeat(22000)]]) {
    assert.throws(() => releaseNotes(args))
  }
})

test('the publication script preserves UTF-8, line breaks and quotes as data', () => {
  const notes = "What's new\n繁體中文和简体中文"
  const version = '1.0.3'
  const url = downloadUrl(version)
  const sha256 = 'b'.repeat(64)
  const sql = publicationSql({ version, notes, url, sha256 })
  const fields = [...sql.matchAll(/0x([a-f0-9]+)/g)].map(([, hex]) => Buffer.from(hex, 'hex').toString())
  assert.deepEqual(fields, [notes, url + '#sha256=' + sha256])
  const update = releaseInfo({ version, notes, url: fields[1] }, '1.0.2')
  assert.equal(update.url, url)
  assert.equal(update.sha256, sha256)
  assert.throws(() => publicationSql({ version, notes, url }))
})

test('only a newer official package with a known digest can be installed', () => {
  const version = '1.0.2'
  const url = downloadUrl(version)
  const check = (url, current = '1.0.1') => releaseInfo({ version, url }, current)
  assert.equal(check(url).sha256, '78f84e97a71ef810d44ef6b1a3371a5ecdae18d3ad3795c1a589834af29ac854')
  assert.equal(check(url + '#sha256=' + 'a'.repeat(64)).sha256, check(url).sha256)
  assert.equal(check(url, version).sha256, undefined)
  assert.equal(check(url, '1.0.3').url, '')
  assert.throws(() => check('file:///untrusted.7z'))
  assert.equal(check('https://example.org/file.7z#sha256=' + 'a'.repeat(64)).sha256, undefined)
  for (const suffix of ['', '#sha256=invalid']) {
    assert.equal(
      releaseInfo({ version: '1.0.3', url: downloadUrl('1.0.3') + suffix }, version).sha256,
      undefined,
    )
  }
})

test('a mismatched 7z leaves no installation or staging directory', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'zhiyu-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'wrong.7z')
  await writeFile(file, 'partial download')
  const result = await installPortable(file, { version: '1.0.2', sha256: 'a'.repeat(64) })
  assert.match(result.error, /校验失败/)
  assert.deepEqual(await readdir(dir), ['wrong.7z'])
})
