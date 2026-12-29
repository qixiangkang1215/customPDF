// Local fixture for desktop tests. Production accounts are stored by the API.
const { randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const derive = require('node:util').promisify(scrypt)

async function hash(password, salt) {
  return derive(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
}
async function credentials(password) {
  const salt = randomBytes(16).toString('hex')
  return { salt, digest: (await hash(password, salt)).toString('hex') }
}
function validPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128 && !!value.trim()
}
async function matches(user, password) {
  return timingSafeEqual(await hash(password, user.salt), Buffer.from(user.digest, 'hex'))
}
function profile({ id, username, name, email, phone, color, legacy }) {
  return { id, username, name, email, phone, color, legacy }
}

function accounts(folder) {
  const file = path.join(folder, 'accounts.json')
  let current = null
  let pending = false
  async function execute(action, data) {
    if (action === 'logout') {
      current = null
      return {}
    }
    let users = []
    try {
      users = JSON.parse(await fs.readFile(file, 'utf8'))
      if (!Array.isArray(users)) throw Error()
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const username = typeof data.username === 'string' ? data.username.trim() : ''
    let user = users.find((u) => u.id === current?.id)
    if (action === 'register' || action === 'login') {
      if (current) return { error: '请先退出当前账号' }
      if (!/^[\p{L}\p{N}_.-]{2,32}$/u.test(username))
        return { error: '账号需为 2–32 位汉字、字母、数字、点、下划线或短横线' }
      user = users.find((u) => u.username.toLowerCase() === username.toLowerCase())
      if (action === 'login') {
        if (!user || !validPassword(data.password) || !(await matches(user, data.password)))
          return { error: '账号或密码不正确' }
        current = profile(user)
        return { user: current }
      }
      if (user) return { error: '该账号已存在，请直接登录' }
      if (!validPassword(data.password)) return { error: '密码需为 8–128 位，不能全为空格' }
      user = {
        id: randomUUID(),
        username,
        name: username,
        color: 0,
        email: '',
        phone: '',
        legacy: users.length === 0,
        ...(await credentials(data.password)),
      }
      users.push(user)
    } else if (!user) return { error: '请重新登录' }
    else if (action === 'profile') {
      const { name, phone, email, color } = data
      if (!name.trim() || name.length > 32) return { error: '昵称需为 1–32 位' }
      if (email && (email.length > 128 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
        return { error: '请输入有效的邮箱地址' }
      if (phone && !/^\+?[\d ()-]{5,25}$/.test(phone)) return { error: '请输入有效的联系电话' }
      if (!Number.isInteger(color) || color < 0 || color > 4) return { error: '请选择头像颜色' }
      Object.assign(user, { name: name.trim(), phone, email, color })
    } else if (action === 'password') {
      if (!validPassword(data.oldPassword) || !(await matches(user, data.oldPassword)))
        return { error: '当前密码不正确' }
      if (!validPassword(data.password)) return { error: '新密码需为 8–128 位，不能全为空格' }
      if (data.password === data.oldPassword) return { error: '新密码需与当前密码不同' }
      Object.assign(user, await credentials(data.password))
    } else return { error: '未知操作' }
    await fs.writeFile(file + '.tmp', JSON.stringify(users), { mode: 0o600 })
    await fs.rename(file + '.tmp', file)
    current = profile(user)
    return { user: current }
  }
  return {
    user: () => current,
    async run(action, data = {}) {
      if (pending) return { error: '请稍后再试' }
      pending = true
      try {
        return await execute(action, data)
      } catch {
        return { error: '无法读写本机账号，请检查数据目录' }
      } finally {
        pending = false
      }
    },
  }
}
module.exports = accounts
