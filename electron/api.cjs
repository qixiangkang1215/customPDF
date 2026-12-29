const { app, utilityProcess } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { promisify } = require('node:util')
const { scrypt, timingSafeEqual } = require('node:crypto')
const { newer } = require('./updates.cjs')

const endpoints = {
  login: ['POST', '/auth/login'],
  register: ['POST', '/auth/register'],
  migrate: ['POST', '/auth/register'],
  profile: ['PUT', '/me/profile'],
  password: ['PUT', '/me/password'],
  preferences: ['PATCH', '/me/preferences'],
  logout: ['POST', '/auth/logout'],
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const libraryRoutes = {
  open: ['POST', '/files/open'],
  edit: ['POST', '/files/edit'],
  favorite: ['PUT', '/files/favorite'],
  remove: ['DELETE', '/files'],
  clear: ['DELETE', '/files/history'],
  import: ['POST', '/files/import'],
  list: ['GET', '/files'],
  logs: ['GET', '/me/login-logs'],
  draftList: ['GET', '/drafts'],
  draftSave: ['PUT', '/drafts'],
  draftRead: ['GET', '/drafts/content'],
  draftDelete: ['DELETE', '/drafts'],
}

function client(folder) {
  const dir = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath()
  const project = app.isPackaged ? path.resolve(dir, '../..') : dir
  const oldFile = path.join(folder, 'accounts.json')
  let service,
    base,
    current = null,
    token = ''
  let queue = Promise.resolve()
  function enqueue(task) {
    const result = queue.then(task)
    queue = result.catch(() => {})
    return result
  }
  function library(action, input = {}) {
    const owner = current?.id
    return enqueue(async () => {
      if (!owner || current?.id !== owner || !Object.hasOwn(libraryRoutes, action))
        return { error: '请重新登录' }
      const [method, route] = libraryRoutes[action]
      try {
        if (action.startsWith('draft')) {
          const { id, revision, base, name, pages, page, data, state } = input
          if (input.owner !== owner) return { error: '请重新登录' }
          if (action === 'draftList') return await request(method, route)
          if (!uuid.test(id)) return { error: '无效草稿' }
          if (action === 'draftRead') return await request(method, route + '?id=' + id)
          if (action === 'draftDelete') return await request(method, route, { id, revision, base })
          if (!(data instanceof Uint8Array) || data.byteLength > 128 * 1024 * 1024)
            return { error: 'PDF 超过 128 MiB' }
          const header = JSON.stringify(
            { id, revision, base, name, pages, page, bytes: data.byteLength, state },
            (_, value) => (value instanceof Map ? [...value] : value),
          )
          if (Buffer.byteLength(header) > 2 * 1024 * 1024) return { error: '编辑信息超过 2 MiB' }
          return await request(method, route, Buffer.concat([Buffer.from(header + '\n'), data]))
        }
        if (action === 'list') {
          const files = []
          do {
            const params = new URLSearchParams({
              view: input.view || 'all',
              q: input.q || '',
              offset: String(files.length),
            })
            const result = await request(method, route + '?' + params)
            if (result.error) return result
            files.push(...result.files)
            if (!result.more || !result.files.length) return { files }
          } while (true)
        }
        if (method === 'GET') return await request(method, route)
        const { id, name, bytes, pages, star, time } = input
        return await request(method, route, { id, name, bytes, pages, star, time })
      } catch {
        return { error: '文件记录服务暂时不可用' }
      }
    })
  }
  function startLocal() {
    return new Promise((resolve, reject) => {
      const child = utilityProcess.fork(path.join(project, 'server/index.mjs'), [], {
        serviceName: '纸屿 API',
      })
      service = child
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error('timeout'))
      }, 12000)
      child.once('message', (value) => {
        clearTimeout(timeout)
        resolve(value)
      })
      child.once('exit', () => {
        clearTimeout(timeout)
        if (service === child) {
          service = undefined
          base = undefined
        }
        reject(Error('API unavailable'))
      })
    })
  }
  async function endpoint() {
    const config = JSON.parse(
      (await fs.readFile(path.join(dir, 'api.json'), 'utf8')).replace(/^\uFEFF/, ''),
    )
    const value = process.env.ZHIYU_API_URL || config.baseUrl
    if (!value && existsSync(path.join(project, 'server/.private/database.json'))) return startLocal()
    if (!value) throw Error('API URL required')
    const url = new URL(value)
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error('Invalid API address')
    return url.href.replace(/\/$/, '')
  }
  async function request(method, route, data) {
    let origin
    try {
      origin = await (base ??= endpoint())
    } catch (e) {
      base = undefined
      throw e
    }
    const upload = Buffer.isBuffer(data)
    const download = route.startsWith('/drafts/content?')
    const res = await fetch(origin + route, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(upload || download ? 120000 : 20000),
      headers: {
        'Content-Type': upload ? 'application/octet-stream' : 'application/json',
        ...(token && route !== '/releases/latest' ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: upload ? data : JSON.stringify(data),
    })
    if (res.ok && download) {
      const raw = Buffer.from(await res.arrayBuffer())
      const split = raw.indexOf(10)
      if (split < 1) throw Error('Invalid draft')
      const header = JSON.parse(raw.toString('utf8', 0, split), (key, value) =>
        key === 'advances' && Array.isArray(value) ? new Map(value) : value,
      )
      const pdf = raw.subarray(split + 1)
      if (pdf.length !== header.bytes || !pdf.subarray(0, 1024).includes('%PDF-'))
        throw Error('Invalid PDF')
      return { draft: { ...header, data: pdf } }
    }
    const result = await res.json()
    if (!res.ok)
      return {
        error: result.error || '账号服务暂时不可用',
        expired: res.status === 401,
        conflict: res.status === 409,
      }
    return result
  }
  async function migrate(data) {
    const users = JSON.parse(await fs.readFile(oldFile, 'utf8'))
    const old = users.find((u) => u.username.toLowerCase() === data.username.trim().toLowerCase())
    if (!old || !uuid.test(old.id) || typeof data.password !== 'string' || data.password.length > 128)
      return null
    const hash = await promisify(scrypt)(data.password, old.salt, 32, {
      N: 131072,
      r: 8,
      p: 1,
      maxmem: 192 * 1024 * 1024,
    })
    return timingSafeEqual(hash, Buffer.from(old.digest, 'hex')) ? old : null
  }
  async function run(action, data = {}) {
    if (!Object.hasOwn(endpoints, action)) return { error: '未知操作' }
    try {
      const [method, route] = endpoints[action]
      if (current && ['login', 'register', 'migrate'].includes(action))
        return { error: '请先退出当前账号' }
      if (action === 'logout') {
        const result = await request(method, route, {}).catch(() => null)
        current = null
        token = ''
        return result?.ok ? {} : { localOnly: true }
      }
      let old
      if (action === 'migrate') {
        old = await migrate(data)
        if (!old) return { error: '本机账号或密码不正确' }
        const { username, name, email, phone, color } = old
        data = { username, name, email, phone, color, password: data.password }
      }
      const result = await request(method, route, data)
      if (result.error) {
        if (result.expired) {
          current = null
          token = ''
        }
        return { error: result.error, expired: result.expired }
      }
      const u = result.user
      if (!uuid.test(u.id)) throw Error('Invalid user')
      const link = path.join(folder, 'history-link-' + u.id + '.json')
      if (old) await fs.writeFile(link, JSON.stringify({ id: old.id, legacy: old.legacy }))
      const local = await fs
        .readFile(link, 'utf8')
        .then(JSON.parse)
        .catch(() => null)
      token = result.token ?? token
      current = { ...u, legacy: local?.legacy === true, localId: uuid.test(local?.id) ? local.id : u.id }
      return { user: current }
    } catch {
      return { error: '无法连接账号服务，请检查网络和 API 配置' }
    }
  }
  async function check() {
    try {
      const result = await request('GET', '/releases/latest')
      if (result.error) return result
      const { version, notes, url } = result
      const available = newer(version, app.getVersion())
      if (url) {
        const parsed = new URL(url)
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || url.length > 2048)
          throw Error()
      }
      return { online: true, version, notes, available, url: available ? url : '' }
    } catch {
      return { error: '无法检查更新，请检查网络和 API 配置' }
    }
  }
  return {
    run: (action, data) => enqueue(() => run(action, data)),
    library,
    async finish() {
      await queue
      if (token) await request('POST', '/auth/logout', {})
    },
    check,
    user: () => current,
    canMigrate: () => existsSync(oldFile),
    stop: () => service?.kill(),
  }
}
module.exports = client
