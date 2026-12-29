import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

const format = 'aes-256-gcm-v1'
export function keyPath() {
  const file = process.env.DRAFT_KEY_FILE
  if (!file) return new URL('./.private/draft.key', import.meta.url)
  if (!isAbsolute(file)) throw Error('DRAFT_KEY_FILE 必须是绝对路径')
  return file
}

export function initKey(file = keyPath()) {
  writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 })
}
export function readKey(file = keyPath()) {
  const stat = statSync(file)
  if (!stat.isFile() || (process.platform !== 'win32' && stat.mode & 0o037))
    throw Error('请限制密钥文件访问权限')
  return draftCipher(readFileSync(file))
}

// The two ciphertexts form one authenticated stream, in state-then-PDF order.
// Keep the PDF length unchanged for the existing MySQL size constraint.
export function draftCipher(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw Error('草稿密钥必须为 32 字节')
  const kid = createHash('sha256').update(key).digest('hex')
  function aad(user, row) {
    return Buffer.from(
      JSON.stringify([
        format,
        kid,
        user,
        row.id,
        row.revision,
        row.name,
        row.pages,
        row.page,
        row.bytes,
      ]),
    )
  }
  function seal(user, row) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    cipher.setAAD(aad(user, row))
    const body = cipher.update(JSON.stringify(row.state), 'utf8').toString('base64')
    const data = cipher.update(row.data)
    cipher.final()
    const state = {
      format,
      kid,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      body,
    }
    return { data, state }
  }
  function open(user, row) {
    const { state, data } = row
    if (state?.format !== format || state.kid !== kid || data.length !== row.bytes)
      throw Error('草稿密钥或格式不匹配')
    const iv = Buffer.from(state.iv, 'base64')
    if (iv.length !== 12) throw Error('草稿格式错误')
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    decipher.setAAD(aad(user, row))
    decipher.setAuthTag(Buffer.from(state.tag, 'base64'))
    const text = decipher.update(Buffer.from(state.body, 'base64'))
    const pdf = decipher.update(data)
    decipher.final()
    return { data: pdf, state: JSON.parse(text.toString('utf8')) }
  }
  async function checkDatabase(db) {
    const [rows] = await db.execute(
      `SELECT 1 FROM pdf_drafts WHERE
       NOT (editor_state->>'$.format' <=> ?) OR NOT (editor_state->>'$.kid' <=> ?) LIMIT 1`,
      [format, kid],
    )
    if (rows.length) throw Error('存在未迁移草稿或密钥不匹配，请检查密钥并离线迁移')
  }
  return { seal, open, checkDatabase }
}
