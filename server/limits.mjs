import { isIP, SocketAddress } from 'node:net'

export function positiveInt(value, fallback, max) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1 || number > max) throw Error('安全配置超出范围')
  return number
}

export function policy(env = process.env) {
  return {
    trustProxy: env.TRUST_LOCAL_PROXY === '1',
    quotaBytes: positiveInt(env.DRAFT_QUOTA_MIB, 1024, 1048576) * 1024 ** 2,
    maxDrafts: positiveInt(env.DRAFT_MAX_COUNT, 100, 10000),
    registrations: positiveInt(env.REGISTRATIONS_PER_DAY, 3, 1000),
  }
}

export function clientIP(req, trustProxy) {
  const peer = req.socket.remoteAddress || 'unknown'
  const real = req.headers['x-real-ip']
  if (!trustProxy || !['127.0.0.1', '::1'].includes(peer) || !isIP(real)) return peer
  return isIP(real) === 6 ? new SocketAddress({ address: real, family: 'ipv6' }).address : real
}

// Bound both window sizes and the number of tracked addresses. Daily successful
// registrations and account lockouts use MySQL and survive service restarts.
export function rateLimits(now = Date.now) {
  const windows = new Map()
  function cleanup() {
    const time = now()
    for (const [key, item] of windows) if (item.until <= time) windows.delete(key)
  }
  function consume(ip, register) {
    const key = (register ? 'register:' : 'auth:') + ip
    const time = now()
    const windowMs = register ? 3600000 : 60000
    const limit = register ? 10 : 30
    let item = windows.get(key)
    if (!item) {
      if (windows.size >= 20000) return 60
      item = { times: [] }
      windows.set(key, item)
    }
    item.times = item.times.filter((start) => start + windowMs > time)
    if (item.times.length >= limit) return Math.ceil((item.times[0] + windowMs - time) / 1000)
    item.times.push(time)
    item.until = time + windowMs
    return 0
  }
  return { cleanup, consume }
}

export async function accountDelay(db, username) {
  const [last] = await db.execute(
    `SELECT login_status, TIMESTAMPDIFF(SECOND, login_at, NOW(3)) AS age
     FROM login_logs WHERE username=? AND login_at>NOW(3)-INTERVAL 30 MINUTE
     ORDER BY login_at DESC,id DESC LIMIT 5`,
    [username],
  )
  if (
    last.length < 5 ||
    last.some((row) => row.login_status === 'success') ||
    last[4].age - last[0].age >= 900
  )
    return 0
  return Math.max(0, 900 - last[0].age)
}
