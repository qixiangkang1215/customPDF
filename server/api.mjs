import { createServer } from 'node:http'
import { randomUUID, randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { transaction } from './db.mjs'
import { errorCode, log } from './logger.mjs'
import { fileAction, filePaths, clearHistory } from './files.mjs'
import { draftAction, upload } from './drafts.mjs'
import { accountDelay, clientIP, policy, rateLimits } from './limits.mjs'
import { readKey } from './draft-crypto.mjs'

const derive = promisify(scrypt)
const digest = (token) => createHash('sha256').update(token).digest('hex')
class ApiError extends Error {
  constructor(status, message, retryAfter) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}
function requireValue(condition, message) {
  if (!condition) throw new ApiError(400, message)
}
function password(value) {
  requireValue(
    typeof value === 'string' && value.length >= 8 && value.length <= 128 && value.trim(),
    '密码需为 8–128 位，不能全为空格',
  )
  return value
}
let deriving = 0
async function hash(value, salt) {
  if (deriving >= 3) throw new ApiError(429, '服务繁忙，请稍后重试')
  deriving++
  try {
    return await derive(value, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
  } finally {
    deriving--
  }
}
async function credentials(value) {
  const salt = randomBytes(16).toString('hex')
  return [salt, (await hash(password(value), salt)).toString('hex')]
}
async function verify(row, value) {
  const actual = await hash(password(value), row?.password_salt ?? '0'.repeat(32))
  if (
    !row?.enabled ||
    row.password_scheme !== 'scrypt-v1' ||
    !timingSafeEqual(actual, Buffer.from(row.password_hash, 'hex'))
  )
    throw new ApiError(403, '账号或密码不正确，或账号已停用')
}
function profile(input) {
  const { name, email = '', phone = '', color = 0 } = input
  requireValue(typeof name === 'string' && name.trim() && name.length <= 32, '昵称需为 1–32 位')
  requireValue(
    typeof email === 'string' &&
      email.length <= 128 &&
      (!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)),
    '请输入有效的邮箱地址',
  )
  requireValue(
    typeof phone === 'string' && (!phone || /^\+?[\d ()-]{5,25}$/.test(phone)),
    '请输入有效的联系电话',
  )
  requireValue(Number.isInteger(color) && color >= 0 && color <= 4, '请选择头像颜色')
  return [name.trim(), email, phone, color]
}
async function user(db, id) {
  const [[row]] = await db.execute(
    `SELECT u.id,u.username,p.nickname AS name,p.email,p.phone,p.avatar_color AS color,
    s.default_mode AS mode,s.remember_recent AS keep,s.skipped_version AS skippedVersion
    FROM users u JOIN user_profiles p ON p.user_id=u.id JOIN user_preferences s ON s.user_id=u.id
    WHERE u.id=? AND u.enabled=1`,
    [id],
  )
  if (!row) throw new ApiError(401, '账号不可用，请重新登录')
  return { ...row, keep: !!row.keep }
}
async function session(db, id, login, previousKey) {
  const token = randomBytes(32).toString('hex')
  const key = digest(token)
  await db.execute(
    'INSERT INTO user_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(NOW(),INTERVAL 7 DAY))',
    [key, id],
  )
  const account = await user(db, id)
  if (previousKey) {
    await db.execute('UPDATE login_logs SET session_hash=? WHERE session_hash=? AND user_id=?', [
      key,
      previousKey,
      id,
    ])
  } else {
    await db.execute(
      "INSERT INTO login_logs (user_id,username,ip_address,login_status,source,session_hash) VALUES (?,?,?,'success',?,?)",
      [id, account.username, login.ip, login.source, key],
    )
  }
  return { token, user: account }
}
async function signIn(pool, data, login, security) {
  const username = typeof data.username === 'string' ? data.username.trim() : ''
  requireValue(
    /^[\p{L}\p{N}_.-]{2,32}$/u.test(username),
    '账号需为 2–32 位汉字、字母、数字、点、下划线或短横线',
  )
  if (login.source === 'register') {
    const fields = profile({ ...data, name: data.name ?? username })
    const [[{ total, retry }]] = await pool.execute(
      `SELECT COUNT(*) AS total, 86400-TIMESTAMPDIFF(SECOND, MIN(login_at), NOW(3)) AS retry
       FROM login_logs WHERE source='register' AND login_status='success'
       AND ip_address=? AND login_at>NOW(3)-INTERVAL 1 DAY`,
      [login.ip],
    )
    if (total >= security.registrations)
      throw new ApiError(429, '此网络过去 24 小时注册数量已达上限，请稍后再试', Math.max(1, retry))
    const secret = await credentials(data.password)
    const id = randomUUID()
    return transaction(pool, async (db) => {
      await db.execute('INSERT INTO users(id,username,password_salt,password_hash) VALUES (?,?,?,?)', [
        id,
        username,
        ...secret,
      ])
      await db.execute(
        'INSERT INTO user_profiles (user_id,nickname,email,phone,avatar_color) VALUES (?,?,?,?,?)',
        [id, ...fields],
      )
      await db.execute('INSERT INTO user_preferences(user_id) VALUES (?)', [id])
      return session(db, id, login)
    })
  }
  password(data.password)
  const result = await transaction(pool, async (db) => {
    // Serialize attempts for the same account even across API processes.
    const [[row]] = await db.execute(
      'SELECT id,password_salt,password_hash,password_scheme,enabled FROM users WHERE username=? FOR UPDATE',
      [username],
    )
    const retry = await accountDelay(db, username)
    if (retry) throw new ApiError(429, '连续登录失败，请稍后再试，最长等待 15 分钟', retry)
    try {
      await verify(row, data.password)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 403) throw error
      await db.execute(
        `INSERT INTO login_logs (user_id,username,ip_address,login_status)
         VALUES (?,?,?,'failed')`,
        [row?.id ?? null, username, login.ip],
      )
      // Commit the failure before releasing the account lock.
      return { failure: error }
    }
    return session(db, row.id, login)
  })
  if (result.failure) throw result.failure
  return result
}
async function latest(pool) {
  const [[release]] =
    await pool.query(`SELECT version,notes,url FROM app_versions WHERE published_at<=NOW()
    ORDER BY CAST(SUBSTRING_INDEX(version,'.',1) AS UNSIGNED) DESC,
    CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(version,'.',2),'.',-1) AS UNSIGNED) DESC,
    CAST(SUBSTRING_INDEX(version,'.',-1) AS UNSIGNED) DESC LIMIT 1`)
  if (!release) throw new ApiError(404, '尚无已发布版本')
  return release
}
async function route(pool, action, body, auth, ip, params, security) {
  if (action === 'GET /health') {
    await pool.query('SELECT 1')
    return { ok: true }
  }
  if (action === 'GET /releases/latest') return latest(pool)
  if (action === 'POST /auth/register' || action === 'POST /auth/login')
    return signIn(
      pool,
      body,
      { ip, source: action.endsWith('register') ? 'register' : 'login' },
      security,
    )
  const token = /^Bearer ([a-f0-9]{64})$/.exec(auth)?.[1]
  if (!token) throw new ApiError(401, '请先登录')
  const key = digest(token)
  if (action === 'PUT /drafts') {
    // Authenticate before accepting a large body, then recheck under the write lock.
    const [[session]] = await pool.execute(
      'SELECT user_id FROM user_sessions WHERE token_hash=? AND expires_at>NOW()',
      [key],
    )
    if (!session) throw new ApiError(401, '登录已过期，请重新登录')
    body = await upload(body, ApiError)
  }
  if (action === 'POST /auth/logout') {
    return transaction(pool, async (db) => {
      await db.execute('DELETE FROM user_sessions WHERE token_hash=?', [key])
      await db.execute(
        "UPDATE login_logs SET logout_at=NOW(3),end_reason='logout',session_hash=NULL WHERE session_hash=?",
        [key],
      )
      return { ok: true }
    })
  }
  return transaction(pool, async (db) => {
    const [[row]] = await db.execute(
      `SELECT u.id,u.password_hash,u.password_salt,u.password_scheme,u.enabled
      FROM user_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>NOW() AND u.enabled=1 FOR UPDATE`,
      [key],
    )
    if (!row) throw new ApiError(401, '登录已过期，请重新登录')
    const id = row.id
    if (action === 'GET /me/login-logs') {
      const [logs] = await db.execute(
        `SELECT username, UNIX_TIMESTAMP(login_at)*1000 AS loginTime, ip_address AS ip,
         login_status AS status, source, UNIX_TIMESTAMP(logout_at)*1000 AS logoutTime, end_reason AS endReason
         FROM login_logs WHERE user_id=? ORDER BY login_at DESC,id DESC LIMIT 100`,
        [id],
      )
      return {
        logs: logs.map((r) => ({
          ...r,
          loginTime: Number(r.loginTime),
          logoutTime: r.logoutTime === null ? null : Number(r.logoutTime),
        })),
      }
    }
    if (action.includes(' /files')) return fileAction(db, id, action, body, params, requireValue)
    if (action.includes(' /drafts'))
      return draftAction(db, id, action, body, params, requireValue, ApiError, security)
    if (action === 'PUT /me/profile') {
      await db.execute(
        'UPDATE user_profiles SET nickname=?,email=?,phone=?,avatar_color=? WHERE user_id=?',
        [...profile(body), id],
      )
    } else if (action === 'PUT /me/password') {
      await verify(row, body.oldPassword)
      requireValue(body.password !== body.oldPassword, '新密码需与当前密码不同')
      const secret = await credentials(body.password)
      await db.execute('UPDATE users SET password_salt=?,password_hash=? WHERE id=?', [...secret, id])
      await db.execute('DELETE FROM user_sessions WHERE user_id=?', [id])
      await db.execute(
        "UPDATE login_logs SET logout_at=NOW(3),end_reason='password_changed',session_hash=NULL WHERE user_id=? AND session_hash<>?",
        [id, key],
      )
      return session(db, id, null, key)
    } else if (action === 'PATCH /me/preferences') {
      const { mode, keep, skippedVersion } = body
      requireValue(
        mode !== undefined || keep !== undefined || skippedVersion !== undefined,
        '缺少设置项',
      )
      requireValue(mode === undefined || ['parse', 'edit'].includes(mode), '无效的打开方式')
      requireValue(keep === undefined || typeof keep === 'boolean', '无效的记录设置')
      if (skippedVersion != null) {
        requireValue(
          typeof skippedVersion === 'string' && skippedVersion === (await latest(db)).version,
          '版本已变化，请重新检查更新',
        )
      }
      await db.execute(
        `UPDATE user_preferences SET default_mode=COALESCE(?,default_mode),
        remember_recent=COALESCE(?,remember_recent), skipped_version=IF(?, ?, skipped_version) WHERE user_id=?`,
        [mode ?? null, keep ?? null, skippedVersion !== undefined, skippedVersion ?? null, id],
      )
      if (keep === false) await clearHistory(db, id)
    } else if (action !== 'GET /me') throw new ApiError(404, '接口不存在')
    return { user: await user(db, id) }
  })
}
async function json(req) {
  if (req.method === 'GET') return {}
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new ApiError(415, '需要 JSON')
  let length = 0
  const chunks = []
  for await (const chunk of req) {
    length += chunk.length
    if (length > 16384) throw new ApiError(413, '请求过大')
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    /* handled below */
  }
  throw new ApiError(400, '无效的 JSON')
}
// Only print known paths. Arbitrary URLs, request data and headers may contain secrets.
const paths = new Set([
  '/api/v1/health',
  '/api/v1/releases/latest',
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/logout',
  '/api/v1/me',
  '/api/v1/me/profile',
  '/api/v1/me/password',
  '/api/v1/me/preferences',
  '/api/v1/me/login-logs',
  ...filePaths,
  '/api/v1/drafts',
  '/api/v1/drafts/content',
])

export async function expireSessions(pool) {
  await transaction(pool, async (db) => {
    const [expired] = await db.query(
      'SELECT token_hash FROM user_sessions WHERE expires_at<=NOW() LIMIT 500 FOR UPDATE SKIP LOCKED',
    )
    if (!expired.length) return
    const keys = expired.map((row) => row.token_hash)
    await db.query(
      `UPDATE login_logs l JOIN user_sessions s ON l.session_hash=s.token_hash
      SET l.logout_at=s.expires_at,l.end_reason='expired',l.session_hash=NULL WHERE s.token_hash IN (?)`,
      [keys],
    )
    await db.query('DELETE FROM user_sessions WHERE token_hash IN (?)', [keys])
  })
}

export function api(pool, write = log, security = { ...policy(), cipher: readKey() }) {
  const limits = rateLimits()
  const registering = new Set()
  const cleanup = setInterval(() => {
    limits.cleanup()
    expireSessions(pool).catch((error) => write('ERROR', '清理过期会话失败 ' + errorCode(error)))
  }, 60000)
  cleanup.unref()
  let transfers = 0
  const server = createServer({ requestTimeout: 120000, headersTimeout: 10000 }, async (req, res) => {
    const start = performance.now()
    const path = req.url.split('?', 1)[0]
    const ip = clientIP(req, security.trustProxy)
    let reserved = false
    const port = req.socket.localPort
    let failure = ''
    function record() {
      res.off('finish', record)
      res.off('close', record)
      const status = res.writableFinished ? res.statusCode : 499
      const level = status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO'
      const duration = (performance.now() - start).toFixed(1)
      write(
        level,
        `[端口=${port}] ${req.method} ${paths.has(path) ? path : '<未知路径>'} ${status} ${duration}ms${failure}`,
      )
    }
    res.once('finish', record)
    res.once('close', record)
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (req.headers.origin) throw new ApiError(403, '仅允许客户端访问')
      if (!paths.has(path)) throw new ApiError(404, '接口不存在')
      const action = req.method + ' ' + path.slice(7)
      if (action === 'PUT /drafts' || action === 'GET /drafts/content') {
        if (transfers >= 2) throw new ApiError(429, '草稿服务繁忙，请稍后重试')
        transfers++
        res.once('close', () => transfers--)
      }
      if (['POST /auth/register', 'POST /auth/login', 'PUT /me/password'].includes(action)) {
        const register = action === 'POST /auth/register'
        const retry = limits.consume(ip, register)
        if (retry)
          throw new ApiError(
            429,
            register ? '注册请求频繁，请稍后再试' : '请求频繁，请一分钟后重试',
            retry,
          )
      }
      const body = action === 'PUT /drafts' ? req : await json(req)
      if (action === 'POST /auth/register') {
        if (registering.has(ip)) throw new ApiError(429, '注册请求频繁，请稍后再试', 1)
        registering.add(ip)
        reserved = true
      }
      const result = await route(
        pool,
        action,
        body,
        req.headers.authorization,
        ip,
        new URLSearchParams(req.url.slice(path.length)),
        security,
      )
      if (action === 'GET /drafts/content') {
        const header = Buffer.from(JSON.stringify(result.header) + '\n')
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Content-Length', header.length + result.data.length)
        res.write(header)
        res.end(result.data)
      } else res.end(JSON.stringify(result))
    } catch (e) {
      if (e instanceof ApiError && e.retryAfter) res.setHeader('Retry-After', String(e.retryAfter))
      if (e.code === 'ER_DUP_ENTRY') e = new ApiError(409, '该账号已存在，请直接登录')
      if (!(e instanceof ApiError)) failure = ' ' + errorCode(e)
      res.statusCode = e instanceof ApiError ? e.status : 503
      res.end(
        JSON.stringify({ error: e instanceof ApiError ? e.message : '数据库暂时不可用，请稍后重试' }),
      )
    } finally {
      if (reserved) registering.delete(ip)
    }
  })
  server.once('close', () => clearInterval(cleanup))
  return server
}
