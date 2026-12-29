import { createServer } from 'node:http'
import accounts from './local-accounts.cjs'

// The default smoke suite must never register accounts in the configured database.
export async function fixture(dir) {
  const auth = accounts(dir)
  const prefs = new Map()
  const libraries = new Map()
  const drafts = new Map()
  const state = { release: { version: '1.0.0', notes: '测试版本', url: '' } }
  const server = createServer(async (req, res) => {
    const send = (value) => res.end(JSON.stringify(value))
    if (req.url === '/api/v1/releases/latest') return send(state.release)
    const actions = {
      'auth/register': 'register',
      'auth/login': 'login',
      'auth/logout': 'logout',
      'me/profile': 'profile',
      'me/password': 'password',
      'me/preferences': 'preferences',
    }
    const action = actions[req.url.slice(8)]
    if (req.url.startsWith('/api/v1/drafts')) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks)
      if (state.draftsOffline) {
        res.statusCode = 503
        return send({ error: '草稿服务暂时不可用' })
      }
      const owner = auth.user().id
      if (!drafts.has(owner)) drafts.set(owner, new Map())
      const store = drafts.get(owner)
      state.currentDrafts = store
      if (req.method === 'PUT') {
        const split = raw.indexOf(10)
        const info = JSON.parse(raw.toString('utf8', 0, split))
        if (store.get(info.id)?.revision !== info.base) {
          res.statusCode = 409
          return send({ error: '版本冲突' })
        }
        store.set(info.id, { ...info, time: Date.now(), data: raw.subarray(split + 1) })
        return send({ ok: true })
      }
      if (req.method === 'DELETE') {
        const { id, revision, base } = JSON.parse(raw)
        const current = store.get(id)
        if (current && current.revision !== revision && current.revision !== base) {
          res.statusCode = 409
          return send({ error: '其他设备已更新草稿，请刷新后再删除' })
        }
        store.delete(id)
        return send({ ok: true })
      }
      const id = new URL(req.url, 'http://localhost').searchParams.get('id')
      if (id) {
        const { data, ...header } = store.get(id)
        res.write(JSON.stringify(header) + '\n')
        return res.end(data)
      }
      return send({ drafts: [...store.values()].map(({ data, state, base, ...info }) => info) })
    }
    let raw = ''
    for await (const buf of req) raw += buf
    const input = JSON.parse(raw || '{}')
    if (req.url === '/api/v1/me/login-logs') return send({ logs: [] })
    if (req.url.startsWith('/api/v1/files')) {
      const owner = auth.user().id
      if (!libraries.has(owner)) libraries.set(owner, new Map())
      const files = libraries.get(owner)
      const { pathname, searchParams } = new URL(req.url, 'http://localhost')
      if (req.method === 'GET') {
        const q = (searchParams.get('q') || '').toLowerCase()
        return send({
          files: [...files.values()]
            .filter((f) => f.name.toLowerCase().includes(q))
            .sort((a, b) => b.time - a.time),
        })
      }
      if (pathname.endsWith('/history')) {
        for (const [id, f] of files) {
          if (!f.star) files.delete(id)
          else Object.assign(f, { time: 0, edited: 0 })
        }
      } else if (req.method === 'DELETE') files.delete(input.id)
      else if (pathname.endsWith('/edit')) files.get(input.id).edited = Date.now()
      else files.set(input.id, { ...files.get(input.id), ...input })
      return send({ ok: true })
    }
    const result = action === 'preferences' ? { user: auth.user() } : await auth.run(action, input)
    if (result.error) {
      res.statusCode = 400
      return send(result)
    }
    if (!result.user) return send({ ok: true })
    const { id } = result.user
    const settings = prefs.get(id) ?? { mode: 'edit', keep: true, skippedVersion: null }
    if (action === 'preferences') Object.assign(settings, input)
    prefs.set(id, settings)
    send({ user: { ...result.user, ...settings }, token: 'test-session' })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  server.unref()
  return {
    state,
    url: 'http://127.0.0.1:' + server.address().port + '/api/v1',
    close: () => server.close(),
  }
}
