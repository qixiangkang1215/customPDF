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
import { nextVersion, publicationSql, releaseNotes } from './release.mjs'
import { downloadUrl } from '../electron/updates.cjs'
import { checksum } from '../electron/portable.cjs'
import { buildUninstaller } from './uninstall/build.mjs'
const require = createRequire(import.meta.url)
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw Error('请使用 Windows x64 版 Node.js 打包')
const binary = require('electron')
const read = (file) => readFileSync(file, 'utf8')
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const { name, productName, main } = pkg
const version = nextVersion(pkg.version)
if (
  lock.version !== pkg.version ||
  lock.packages[''].version !== pkg.version ||
  JSON.parse(read('updates.json')).version !== pkg.version
)
  throw Error('当前版本与锁文件或更新记录不一致')
const archiveName = (v) => productName + '-' + v + '-win-x64.7z'
const archive = archiveName(version)
const target = path.join('release', archive)
if (existsSync(target)) throw Error('已有同版本压缩包，已停止打包：' + target)
const notes = releaseNotes(process.argv.slice(2), 'release/' + archiveName(pkg.version))
const url = downloadUrl(version)
const update = { version, notes, url }
const json = (data) => JSON.stringify(data, null, 2) + '\n'
const changelog = read('CHANGELOG.md')
const heading = '## v' + pkg.version
const headings = changelog.split(/\r?\n/).filter((line) => line.startsWith('## v'))
if (headings[0] !== heading || headings.includes('## v' + version))
  throw Error('请核对 CHANGELOG.md 的版本记录')
const readme = read('README.md')
const link = /^\*\*\[下载纸屿 PDF .*$/m
if (!link.test(readme)) throw Error('缺少 README 下载链接')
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
writeFileSync(root + '/updates.json', json(update))
writeFileSync(path.join(out, '升级说明.txt'), '纸屿 PDF v' + version + '\n\n' + notes + '\n')
for (const dir of ['electron', 'dist']) copyTree(dir, root + '/' + dir)
const { packages } = lock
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
await buildUninstaller(out, version, icon)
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
const sha256 = await checksum(packed)
const destination = path.join('release', productName)
const previous = path.join(stage, 'previous')
const size = (statSync(packed).size / 2 ** 20).toFixed(2)
const download =
  '**[下载纸屿 PDF ' +
  version +
  ' · Windows x64 便携版（7z，约 ' +
  Math.round(size) +
  ' MiB）](' +
  url +
  ')**'
const entry =
  '## v' +
  version +
  '\n\n' +
  notes
    .split('\n')
    .map((line) => '- ' + line)
    .join('\n') +
  '\n\n'
pkg.version = lock.version = packages[''].version = version
const files = {
  'package.json': json(pkg),
  'package-lock.json': json(lock),
  'updates.json': json(update),
  'CHANGELOG.md': changelog.replace(heading, () => entry + heading),
  'README.md': readme.replace(link, download),
}
const sql = path.join('release', 'publish-' + version + '.sql')
const backup = new Map()
if (read('README.md') !== readme || read('CHANGELOG.md') !== changelog)
  throw Error('打包期间发布文档发生变化，请检查后重试')
if (existsSync(target) || existsSync(sql)) throw Error('已有同版本发布文件')
if (existsSync(destination)) renameSync(destination, previous)
try {
  renameSync(out, destination)
  renameSync(packed, target)
  for (const [file, data] of Object.entries(files)) {
    backup.set(file, readFileSync(file))
    writeFileSync(file, data)
  }
  writeFileSync(sql, publicationSql({ ...update, sha256 }), { flag: 'wx' })
} catch (error) {
  for (const [file, data] of backup) writeFileSync(file, data)
  if (!existsSync(packed)) renameSync(target, packed)
  if (!existsSync(out)) renameSync(destination, out)
  if (existsSync(previous)) renameSync(previous, destination)
  throw error
}
if (existsSync(previous)) console.log('上次的便携目录已备份到 ' + previous)
else rmSync(stage, { recursive: true })
console.log(path.join(destination, productName + '.exe'))
console.log(target, size + ' MiB', '\n' + notes, '\n' + sql)
