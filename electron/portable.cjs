const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')
const execFile = promisify(require('node:child_process').execFile)

async function checksum(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// Reserve a fresh directory atomically. Windows may lock an extracted EXE against moves.
async function createDestination(destination) {
  for (let n = 1; n <= 100; n++) {
    const folder = destination + (n === 1 ? '' : ' (' + n + ')')
    try {
      await fs.mkdir(folder)
      return folder
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw Error('No free destination')
}

async function installPortable(file, { version, sha256 }) {
  if (!/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version) || !/^[0-9a-f]{64}$/.test(sha256))
    return { error: '版本已变化，请重新检查更新' }
  const stat = await fs.lstat(file)
  if (!stat.isFile() || path.extname(file).toLowerCase() !== '.7z' || stat.size > 512 * 1024 ** 2)
    return { error: '请选择完整的新版 7z 安装包' }
  const parent = path.dirname(file)
  const stage = await fs.mkdtemp(path.join(parent, '.zhiyu-'))
  let pending
  try {
    // Unpack the same bytes we verified, even if the browser replaces its download.
    const archive = path.join(stage, 'update.7z')
    await fs.copyFile(file, archive, fs.constants.COPYFILE_EXCL)
    if ((await checksum(archive)) !== sha256) return { error: '安装包校验失败，请确认版本或重新下载' }
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe')
    const product = '纸屿 PDF'
    const root = await createDestination(path.join(parent, product + ' v' + version))
    pending = root
    await execFile(tar, ['-xf', archive, '--strip-components', '1', '-C', root], {
      windowsHide: true,
      timeout: 180000,
    })
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'resources/app/package.json'), 'utf8'))
    const exe = product + '.exe'
    if (
      manifest.name !== 'cutom-pdf' ||
      manifest.version !== version ||
      !(await fs.lstat(path.join(root, exe))).isFile()
    )
      return { error: '安装包版本不符，请重新下载' }
    pending = undefined
    return { executable: path.join(root, exe) }
  } finally {
    const cleanup = { recursive: true, force: true, maxRetries: 4 }
    await fs.rm(stage, cleanup).catch(() => {})
    if (pending) await fs.rm(pending, cleanup).catch(() => {})
  }
}
module.exports = { checksum, installPortable }
