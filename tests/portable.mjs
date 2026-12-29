import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const json = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const { productName, version } = json('package.json')
const archive = path.resolve('release', productName + '-' + version + '-win-x64.7z')
const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe')
const tmp = path.resolve('tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(path.join(tmp, 'portable-test-'))
try {
  execFileSync(tar, ['-xf', archive, '-C', dir], { stdio: 'inherit' })
  assert.deepEqual(readdirSync(dir), [productName])
  const app = path.join(dir, productName)
  assert.deepEqual(readdirSync(path.join(app, 'locales')).sort(), [
    'en-US.pak',
    'zh-CN.pak',
    'zh-TW.pak',
  ])
  assert.equal(json(path.join(app, 'resources/app/package.json')).version, version)
  const api = new URL(json('api.json').releaseBaseUrl)
  assert.equal(api.protocol, 'https:')
  assert.deepEqual(json(path.join(app, 'api.json')), { baseUrl: api.href })
  const exe = path.join(app, productName + '.exe')
  for (const test of ['tests/smoke.mjs', 'tests/drafts.mjs']) {
    execFileSync(process.execPath, [test], {
      env: { ...process.env, TEST_EXE: exe },
      stdio: 'inherit',
    })
  }
} finally {
  if (path.dirname(dir) === tmp) rmSync(dir, { recursive: true, maxRetries: 4 })
}
