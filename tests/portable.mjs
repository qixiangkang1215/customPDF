import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { checksum, installPortable } from '../electron/portable.cjs'
import { releaseInfo } from '../electron/updates.cjs'

const json = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const { productName, version } = json('package.json')
const archive = path.resolve('release', productName + '-' + version + '-win-x64.7z')
const tmp = path.resolve('tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(path.join(tmp, 'portable-test-'))
try {
  const update = json('updates.json')
  const download = path.join(dir, path.basename(archive))
  copyFileSync(archive, download)
  const sha256 = await checksum(archive)
  const info = releaseInfo({ ...update, url: update.url + '#sha256=' + sha256 }, '0.0.0')
  assert.equal(info.sha256, sha256)
  const existing = path.join(dir, productName + ' v' + version)
  mkdirSync(existing)
  const app = existing + ' (2)'
  const result = await installPortable(download, info)
  assert.equal(result.executable, path.join(app, productName + '.exe'), result.error)
  assert.deepEqual(readdirSync(existing), [])
  assert.equal(readdirSync(dir).length, 3)
  assert.deepEqual(readdirSync(path.join(app, 'locales')).sort(), [
    'en-US.pak',
    'zh-CN.pak',
    'zh-TW.pak',
  ])
  assert.equal(json(path.join(app, 'resources/app/package.json')).version, version)
  assert.equal(update.version, version)
  assert.deepEqual(json(path.join(app, 'resources/app/updates.json')), update)
  assert(update.notes.trim())
  assert.equal(
    readFileSync(path.join(app, '升级说明.txt'), 'utf8'),
    productName + ' v' + version + '\n\n' + update.notes + '\n',
  )
  assert.equal(decodeURIComponent(new URL(update.url).pathname.split('/').pop()), path.basename(archive))
  assert(readFileSync('README.md', 'utf8').includes(update.url))
  assert.equal(json('package-lock.json').packages[''].version, version)
  const latest = readFileSync('CHANGELOG.md', 'utf8').split(/^## v/m)[1]
  assert.equal(latest.split(/\r?\n/)[0], version)
  for (const note of update.notes.split('\n')) assert(latest.includes('- ' + note))
  const api = new URL(json('api.json').releaseBaseUrl)
  assert.equal(api.protocol, 'https:')
  assert.deepEqual(json(path.join(app, 'api.json')), { baseUrl: api.href })
  const exe = path.join(app, productName + '.exe')
  const uninstall = path.join(app, '卸载纸屿 PDF.exe')
  assert(existsSync(uninstall), 'Missing uninstaller')
  for (const test of ['tests/smoke.mjs', 'tests/drafts.mjs']) {
    execFileSync(process.execPath, [test], {
      env: { ...process.env, TEST_EXE: exe },
      stdio: 'inherit',
    })
  }
  const runner = path.join(dir, 'UninstallTest.exe')
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  execFileSync(
    compiler,
    ['/nologo', '/codepage:65001', '/out:' + runner, path.join('tests', 'UninstallTest.cs')],
    { stdio: 'inherit' },
  )
  execFileSync(runner, [app, version], { stdio: 'inherit', timeout: 30000 })
  for (let i = 0; i < 150 && existsSync(uninstall); i++) await delay(100)
  assert.deepEqual(readdirSync(app, { recursive: true }).sort(), [
    'api.json',
    'resources',
    path.join('resources', 'app'),
    path.join('resources', 'app', 'my-document.pdf'),
  ])
  console.log(
    'Verified cancel, locked app, version mismatch, uninstall, self-cleanup and preserved personal files',
  )
} finally {
  if (path.dirname(dir) === tmp) rmSync(dir, { recursive: true, maxRetries: 4 })
}
