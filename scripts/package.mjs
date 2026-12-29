import { copyFileSync, mkdirSync, readdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { NtExecutable, NtExecutableResource, Resource, Data } from 'resedit'
const require = createRequire(import.meta.url)
const binary = require('electron')
if (process.platform !== 'win32') throw Error('此打包脚本适用于 Windows')
const out = 'release/纸屿 PDF'
const root = out + '/resources/app'
function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const item of readdirSync(from, { withFileTypes: true })) {
    if (['default_app.asar', 'electron.exe'].includes(item.name)) continue
    const src = path.join(from, item.name),
      dest = path.join(to, item.name)
    if (item.isDirectory()) copyTree(src, dest)
    else copyFileSync(src, dest)
  }
}
copyTree(path.dirname(binary), out)
copyFileSync('api.json', path.join(out, 'api.json'))
mkdirSync(root, { recursive: true })
const { name, productName, version, main } = JSON.parse(readFileSync('package.json', 'utf8'))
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
console.log(out + '/纸屿 PDF.exe')
