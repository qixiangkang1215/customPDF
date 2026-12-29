import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  renameSync,
  statSync,
  rmSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { NtExecutable, NtExecutableResource, Resource, Data } from 'resedit'
const require = createRequire(import.meta.url)
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw Error('请使用 Windows x64 版 Node.js 打包')
const binary = require('electron')
const { name, productName, version, main } = JSON.parse(readFileSync('package.json', 'utf8'))
const { releaseBaseUrl } = JSON.parse(readFileSync('api.json', 'utf8').replace(/^\uFEFF/, ''))
const api = new URL(releaseBaseUrl)
if (api.protocol !== 'https:' || api.username || api.password || api.search || api.hash)
  throw Error('请在 api.json 中配置有效的 HTTPS releaseBaseUrl')
const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe')
const locales = ['zh-CN.pak', 'zh-TW.pak', 'en-US.pak']
const runtime = path.dirname(binary)
mkdirSync('release', { recursive: true })
mkdirSync('tmp', { recursive: true })
const stage = mkdtempSync('tmp/package-')
const out = path.join(stage, productName)
const root = path.join(out, 'resources/app')
const archive = productName + '-' + version + '-win-x64.7z'
function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const item of readdirSync(from, { withFileTypes: true })) {
    if (from === runtime && ['locales', 'electron.exe'].includes(item.name)) continue
    if (item.name === 'default_app.asar') continue
    const src = path.join(from, item.name),
      dest = path.join(to, item.name)
    if (item.isDirectory()) copyTree(src, dest)
    else copyFileSync(src, dest)
  }
}
copyTree(runtime, out)
mkdirSync(path.join(out, 'locales'))
for (const locale of locales)
  copyFileSync(path.join(runtime, 'locales', locale), path.join(out, 'locales', locale))
writeFileSync(path.join(out, 'api.json'), JSON.stringify({ baseUrl: api.href }, null, 2) + '\n')
mkdirSync(root, { recursive: true })
const exe = NtExecutable.from(readFileSync(binary), { ignoreCert: true })
const resources = NtExecutableResource.from(exe)
const group = Resource.IconGroupEntry.fromEntries(resources.entries)[0]
const icon = Data.RawIconItem.from(readFileSync('public/icon.png'), 256, 256, 32)
Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, [icon])
for (const info of Resource.VersionInfo.fromEntries(resources.entries)) {
  info.setFileVersion(version)
  info.setProductVersion(version)
  for (const lang of info.getAllLanguagesForStringValues()) {
    info.setStringValues(lang, {
      ProductName: productName,
      FileDescription: productName,
      InternalName: name,
      OriginalFilename: productName + '.exe',
      CompanyName: '',
    })
  }
  info.outputToResourceEntries(resources.entries)
}
resources.outputResource(exe)
writeFileSync(out + '/' + productName + '.exe', Buffer.from(exe.generate()))
writeFileSync(root + '/package.json', JSON.stringify({ name, productName, version, main }))
for (const dir of ['electron', 'dist']) copyTree(dir, root + '/' + dir)
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const notices = Object.keys(packages)
  .filter((dir) => dir && !packages[dir].dev)
  .map((dir) => {
    const license = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE-MIT'].find((n) =>
      existsSync(dir + '/' + n),
    )
    return license ? dir + '\n' + readFileSync(dir + '/' + license, 'utf8') : ''
  })
for (const license of [
  '@embedpdf/pdfium/LICENSE.pdfium',
  '@expo-google-fonts/noto-sans-sc/LICENSE_FONT',
]) {
  notices.push(license + '\n' + readFileSync('node_modules/' + license, 'utf8'))
}
writeFileSync(out + '/THIRD_PARTY.txt', notices.join('\n\n'))
const packed = path.join(stage, archive)
console.log('正在压缩 ' + archive)
execFileSync(
  tar,
  [
    '-cf',
    packed,
    '--format=7zip',
    '--options',
    '7zip:compression=lzma2,7zip:compression-level=5',
    '-C',
    stage,
    productName,
  ],
  { stdio: 'inherit' },
)

// Read the archive back before replacing the last working build.
execFileSync(tar, ['-xOf', packed], { stdio: ['ignore', 'ignore', 'inherit'] })
const destination = path.join('release', productName)
const previous = path.join(stage, 'previous')
if (existsSync(destination)) renameSync(destination, previous)
try {
  renameSync(out, destination)
  renameSync(packed, path.join('release', archive))
} catch (error) {
  if (!existsSync(out)) renameSync(destination, out)
  if (existsSync(previous)) renameSync(previous, destination)
  throw error
}
if (existsSync(previous)) console.log('上次的便携目录已备份到 ' + previous)
else rmSync(stage, { recursive: true })
console.log(path.join(destination, productName + '.exe'))
console.log(
  'release/' + archive,
  (statSync(path.join('release', archive)).size / 2 ** 20).toFixed(2) + ' MiB',
)
