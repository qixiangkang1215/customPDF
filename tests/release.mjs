import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextVersion, publicationSql, releaseNotes } from '../scripts/release.mjs'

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
  const url = 'https://example.org/file.7z'
  const sql = publicationSql({ version: '1.0.1', notes, url })
  assert.deepEqual(
    [...sql.matchAll(/0x([a-f0-9]+)/g)].map(([, hex]) => Buffer.from(hex, 'hex').toString()),
    [notes, url],
  )
})
