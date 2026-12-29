const { app, BrowserWindow, dialog, ipcMain, protocol, net, session, shell } = require('electron')
const client = require('./api.cjs')
const { installPortable } = require('./portable.cjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { randomUUID } = require('node:crypto')
const origin = 'paper://local/'
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'paper',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

let win
const recent = new Map()
// Only known font files are readable here. Never resolve a path supplied by a PDF.
const systemFonts = new Map([
  ['SimSun', ['simsun.ttc']],
  ['SimHei', ['simhei.ttf']],
  ['KaiTi', ['simkai.ttf']],
  ['FangSong', ['simfang.ttf']],
  ['Microsoft YaHei', ['msyh.ttc', 'msyhbd.ttc']],
  ['Times New Roman', ['times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf']],
  ['Arial', ['arial.ttf', 'arialbd.ttf', 'ariali.ttf', 'arialbi.ttf']],
  ['Courier New', ['cour.ttf', 'courbd.ttf', 'couri.ttf', 'courbi.ttf']],
  ['Calibri', ['calibri.ttf', 'calibrib.ttf', 'calibrii.ttf', 'calibriz.ttf']],
  ['Century Gothic', ['GOTHIC.TTF', 'GOTHICB.TTF', 'GOTHICI.TTF', 'GOTHICBI.TTF']],
])
const auth = client(app.getPath('userData'))
function historyPath() {
  const user = auth.user()
  if (!user) throw Error('请先登录')
  return path.join(
    app.getPath('userData'),
    user.legacy ? 'paths.json' : 'paths-' + user.localId + '.json',
  )
}
async function savePaths() {
  await fs.writeFile(historyPath(), JSON.stringify([...recent]))
}
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (
      !win ||
      event.senderFrame !== win.webContents.mainFrame ||
      !event.senderFrame.url.startsWith(origin)
    )
      throw Error('无效请求')
    return fn(...args)
  })
}

async function loadHistory() {
  recent.clear()
  if (!auth.user()) return
  try {
    for (const [id, file] of JSON.parse(await fs.readFile(historyPath(), 'utf8'))) recent.set(id, file)
  } catch {
    /* 首次启动或记录已清除 */
  }
}
async function start() {
  const root = path.join(__dirname, '../dist')
  protocol.handle('paper', async (req) => {
    const url = new URL(req.url)
    const file = path.resolve(root, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (url.host !== 'local' || !file.startsWith(root + path.sep))
      return new Response(null, { status: 403 })
    const res = await net.fetch(pathToFileURL(file).href)
    const headers = new Headers(res.headers)
    if (file.endsWith('.mjs')) headers.set('content-type', 'text/javascript')
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; object-src 'none'; frame-src 'none'; base-uri 'none'",
    )
    return new Response(res.body, { status: res.status, headers })
  })
  session.defaultSession.setPermissionRequestHandler((_wc, _p, done) => done(false))
  handle('account', async (action, data) => {
    if (action === 'session') {
      const version = app.getVersion()
      const current = require('../updates.json')
      return {
        user: auth.user(),
        version,
        notes: current.version === version ? current.notes : '',
        canMigrate: auth.canMigrate(),
      }
    }
    const result = await auth.run(action, data)
    if (result.expired || (!result.error && ['login', 'register', 'migrate', 'logout'].includes(action)))
      await loadHistory()
    return result
  })
  let release = null
  let installing = false
  handle('library', (action, data) => auth.library(action, data))
  handle('check-updates', async () => {
    release = await auth.check()
    const { sha256, ...info } = release
    return { ...info, canInstall: Boolean(sha256) && process.platform === 'win32' }
  })
  handle('open-release', async (version) => {
    if (!release?.url || version !== release.version) return false
    await shell.openExternal(release.url)
    return true
  })
  handle('install-release', async (version) => {
    const target = release
    if (installing || !target?.sha256 || version !== target.version || process.platform !== 'win32')
      return { error: '版本已变化，请重新检查更新' }
    installing = true
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        defaultPath: app.getPath('downloads'),
        properties: ['openFile'],
        filters: [{ name: '7z', extensions: ['7z'] }],
      })
      if (canceled || !filePaths.length) return {}
      const result = await installPortable(filePaths[0], target)
      if (result.executable) shell.showItemInFolder(result.executable)
      return result
    } catch {
      return { error: '解压失败，请检查磁盘空间、目录权限和系统 7z 支持' }
    } finally {
      installing = false
    }
  })
  handle('font', async (family, bold, italic) => {
    const file = systemFonts.get(family)?.[(bold ? 1 : 0) + (italic ? 2 : 0)]
    if (!file || process.platform !== 'win32') return null
    try {
      return new Uint8Array(await fs.readFile(path.join(process.env.SystemRoot, 'Fonts', file)))
    } catch {
      return null
    }
  })
  handle('window', (action) => {
    if (action === 'isMaximized') return win.isMaximized()
    if (action === 'close') win.close()
    if (action === 'min') win.minimize()
    if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  handle('remember', async (file) => {
    if (!auth.user()) return
    if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.pdf$/i.test(file)) return
    const id = [...recent].find(([, p]) => p === file)?.[0] || randomUUID()
    recent.delete(id)
    recent.set(id, file)
    await savePaths()
    return id
  })
  handle('reopen', async (id) => {
    if (!auth.user()) return null
    const file = recent.get(id)
    if (!file || !/\.pdf$/i.test(file)) return
    try {
      return new Uint8Array(await fs.readFile(file))
    } catch {
      return null
    }
  })
  handle('forget', async (ids) => {
    if (!auth.user()) return
    for (const id of ids) recent.delete(id)
    await savePaths()
  })
  handle('save', async (name, bytes, locale) => {
    const ext = path.extname(name).slice(1).toLowerCase()
    if (!['pdf', 'png', 'jpg', 'txt', 'json', 'zip'].includes(ext) || !(bytes instanceof Uint8Array))
      throw Error()
    const { filePath } = await dialog.showSaveDialog(win, {
      title: locale === 'en-US' ? 'Save As' : locale === 'zh-TW' ? '另存新檔' : '另存为',
      defaultPath: path.basename(name),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (!filePath) return false
    if (path.extname(filePath).toLowerCase() !== '.' + ext) throw Error('文件扩展名不匹配')
    await fs.writeFile(filePath, bytes)
    return true
  })
  createWindow()
}
function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 890,
    minWidth: 1000,
    minHeight: 680,
    frame: false,
    title: '纸屿 PDF',
    icon: path.join(__dirname, '../dist/icon.png'),
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  const syncMaximized = () => win.webContents.send('window-maximized', win.isMaximized())
  win.on('maximize', syncMaximized)
  win.on('unmaximize', syncMaximized)
  win.on('restore', syncMaximized)
  win.on('closed', () => {
    win = null
  })
  win.once('ready-to-show', () => win.show())
  win.loadURL(origin)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.whenReady().then(start)
}
app.on('window-all-closed', () => app.quit())
let finished = false,
  closing = false
app.on('will-quit', (event) => {
  if (finished || !auth.user()) {
    auth.stop()
    return
  }
  event.preventDefault()
  if (closing) return
  closing = true
  // Give pending edits and logout a chance to commit before stopping the local API.
  Promise.race([auth.finish(), new Promise((resolve) => setTimeout(resolve, 5000))])
    .catch(() => {})
    .finally(() => {
      finished = true
      app.quit()
    })
})
