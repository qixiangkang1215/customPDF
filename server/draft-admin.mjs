import { isDeepStrictEqual } from 'node:util'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { openPool, transaction } from './db.mjs'
import { fields } from './drafts.mjs'
import { initKey, readKey } from './draft-crypto.mjs'
import { errorCode } from './logger.mjs'

// Run offline. One transaction protects the whole migration; only one PDF is
// read into application memory at a time. Never change revisions or saved_at.
export async function migrateDrafts(db, cipher, migrate = false) {
  const [keys] = await db.execute('SELECT user_id,draft_id FROM pdf_drafts ORDER BY user_id,draft_id')
  let converted = 0
  for (const { user_id: user, draft_id: id } of keys) {
    const read = async () => {
      const [[row]] = await db.execute(
        `SELECT ${fields},editor_state AS state,pdf_data AS data FROM pdf_drafts
         WHERE user_id=? AND draft_id=? FOR UPDATE`,
        [user, id],
      )
      if (!row) throw Error('草稿在迁移中发生变化')
      return row
    }
    const row = await read()
    if (row.state?.format !== undefined || row.state?.kid !== undefined) {
      cipher.open(user, row)
      continue
    }
    if (!migrate || !Number.isFinite(row.state?.zoom) || !row.data.subarray(0, 1024).includes('%PDF-'))
      throw Error('草稿格式无效或尚未迁移')
    const sealed = cipher.seal(user, row)
    await db.execute(
      'UPDATE pdf_drafts SET editor_state=?,pdf_data=?,saved_at=saved_at WHERE user_id=? AND draft_id=?',
      [JSON.stringify(sealed.state), sealed.data, user, id],
    )
    const stored = await read()
    const restored = cipher.open(user, stored)
    if (
      stored.time !== row.time ||
      stored.revision !== row.revision ||
      !row.data.equals(restored.data) ||
      !isDeepStrictEqual(row.state, restored.state)
    )
      throw Error('草稿回读校验失败')
    converted++
  }
  return { verified: keys.length, converted }
}

async function main(action) {
  if (action === 'init') {
    if (!process.env.DRAFT_KEY_FILE)
      mkdirSync(new URL('./.private/', import.meta.url), { recursive: true, mode: 0o700 })
    initKey()
    console.log('草稿密钥已创建，请单独安全备份。')
    return
  }
  if (!['verify', 'migrate'].includes(action))
    throw Error('Usage: node draft-admin.mjs init|verify|migrate')
  const cipher = readKey()
  const pool = openPool()
  try {
    console.log(await transaction(pool, (db) => migrateDrafts(db, cipher, action === 'migrate')))
  } finally {
    await pool.end()
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv[2]).catch((error) => {
    console.error('草稿管理操作失败，请检查参数、密钥权限、数据库和备份', errorCode(error))
    process.exitCode = 1
  })
}
