import { execFileSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Data } from 'resedit'
import { checksum } from '../../electron/portable.cjs'

// Compile the exact contents of this build into the uninstaller, outside the archive tree.
export async function buildUninstaller(out, version, icon) {
  const stage = path.dirname(out)
  const manifest = path.join(stage, 'uninstall-files.txt')
  const entries = []
  for (const file of readdirSync(out, { recursive: true, withFileTypes: true })) {
    if (file.isDirectory()) continue
    if (!file.isFile()) throw Error('便携目录中存在非普通文件：' + file.name)
    const full = path.join(file.parentPath, file.name)
    entries.push((await checksum(full)) + '\t' + path.relative(out, full))
  }
  writeFileSync(manifest, entries.sort().join('\n'))
  const metadata = path.join(stage, 'uninstall-version.cs')
  writeFileSync(metadata, '[assembly: System.Reflection.AssemblyVersion("' + version + '.0")]')
  const ico = new Data.IconFile()
  ico.icons.push({ data: icon })
  const iconPath = path.join(stage, 'uninstall.ico')
  writeFileSync(iconPath, Buffer.from(ico.generate()))
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  execFileSync(
    compiler,
    [
      '/nologo',
      '/target:winexe',
      '/platform:x64',
      '/optimize+',
      '/codepage:65001',
      '/win32icon:' + iconPath,
      '/resource:' + manifest + ',files',
      '/out:' + path.join(out, '卸载纸屿 PDF.exe'),
      metadata,
      path.join('scripts', 'uninstall', 'Uninstall.cs'),
    ],
    { stdio: 'inherit' },
  )
}
