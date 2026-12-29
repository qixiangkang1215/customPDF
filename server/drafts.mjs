import { checkFile, validId } from './files.mjs'

const maxPdf = 128 * 1024 * 1024
const maxHeader = 2 * 1024 * 1024
const uuid = (v) => validId(v) && v.length === 36
export const fields = `draft_id AS id, revision, file_name AS name, page_count AS pages,
  current_page AS page, size_bytes AS bytes, UNIX_TIMESTAMP(saved_at)*1000 AS time`

// A single UTF-8 JSON line followed by the original bytes, without base64 expansion.
export async function upload(req, ApiError) {
  if (req.headers['content-type'] !== 'application/octet-stream')
    throw new ApiError(415, '需要二进制草稿')
  const length = Number(req.headers['content-length'])
  if (!Number.isSafeInteger(length) || length <= 0 || length > maxPdf + maxHeader + 1)
    throw new ApiError(413, '草稿大小无效或超过限制')
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks)
  const split = raw.indexOf(10)
  if (split < 1 || split > maxHeader || raw.length !== length)
    throw new ApiError(400, '草稿头无效或超过 2 MiB')
  const data = raw.subarray(split + 1)
  if (data.length > maxPdf) throw new ApiError(413, 'PDF 超过 128 MiB')
  try {
    const header = JSON.parse(raw.toString('utf8', 0, split))
    if (header && typeof header === 'object' && !Array.isArray(header)) return { ...header, data }
  } catch {}
  throw new ApiError(400, '无效的草稿信息')
}

export async function draftAction(db, user, action, body, params, check, ApiError, security) {
  if (action === 'GET /drafts') {
    const [rows] = await db.execute(
      `SELECT ${fields} FROM pdf_drafts WHERE user_id=? ORDER BY saved_at DESC,draft_id`,
      [user],
    )
    return { drafts: rows.map((r) => ({ ...r, time: Number(r.time) })) }
  }
  const id = action === 'GET /drafts/content' ? params.get('id') : body.id
  check(uuid(id), '草稿标识无效')
  const key = [user, id]
  if (action === 'GET /drafts/content') {
    const [[row]] = await db.execute(
      `SELECT ${fields}, editor_state AS state, pdf_data AS data
       FROM pdf_drafts WHERE user_id=? AND draft_id=?`,
      key,
    )
    if (!row) throw new ApiError(404, '草稿不存在，请刷新草稿箱')
    try {
      const { data, state } = security.cipher.open(user, row)
      return {
        data,
        header: {
          id: row.id,
          revision: row.revision,
          name: row.name,
          pages: row.pages,
          page: row.page,
          bytes: row.bytes,
          time: Number(row.time),
          state,
        },
      }
    } catch {
      throw new ApiError(503, '草稿解密或完整性校验失败，请联系管理员')
    }
  }
  check(action === 'PUT /drafts' || action === 'DELETE /drafts', '不支持的草稿操作')
  const { revision, base, state, name, pages, page, bytes, data } = body
  check(uuid(revision), '草稿版本无效')
  const [[current]] = await db.execute(
    'SELECT revision FROM pdf_drafts WHERE user_id=? AND draft_id=? FOR UPDATE',
    key,
  )
  if (action === 'DELETE /drafts') {
    if (current && current.revision !== revision && current.revision !== base)
      throw new ApiError(409, '其他设备已更新草稿，请刷新后再删除')
    await db.execute('DELETE FROM pdf_drafts WHERE user_id=? AND draft_id=?', key)
    return { ok: true }
  }
  checkFile(body, check)
  check(bytes === data.length && data.subarray(0, 1024).includes('%PDF-'), 'PDF 数据无效')
  check(Number.isInteger(page) && page > 0 && page <= pages, '编辑页无效')
  check(!base || uuid(base), '原版本无效')
  check(
    Number.isFinite(state?.zoom) &&
      state.zoom >= 0.4 &&
      state.zoom <= 3 &&
      (state.fileId === undefined || validId(state.fileId)),
    '编辑状态无效',
  )
  const pending = state.pending
  if (pending !== undefined) {
    check(
      pending?.page === page &&
        [pending.block, pending.original].every(
          (b) =>
            typeof b?.text === 'string' &&
            Array.isArray(b.ids) &&
            b.ids.every(Number.isSafeInteger) &&
            ['x', 'y', 'size', 'width', 'angle'].every((k) => Number.isFinite(b[k])),
        ),
      '文字编辑信息无效',
    )
  }
  // Retried writes after a lost response must not create a second draft.
  if (current?.revision === revision) return { ok: true }
  if ((current ? current.revision : undefined) !== base)
    throw new ApiError(409, '其他设备已更改或删除草稿')
  // route() holds the user's row lock until commit. Exclude the old copy so
  // retries and replacements never charge for two copies of one draft.
  const [[usage]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(size_bytes + JSON_STORAGE_SIZE(editor_state)),0) AS used
     FROM pdf_drafts WHERE user_id=? AND draft_id<>?`,
    key,
  )
  if (usage.total >= security.maxDrafts || Number(usage.used) + bytes > security.quotaBytes)
    throw new ApiError(413, '云草稿容量或数量已达上限，请清理草稿后重试')
  const encrypted = security.cipher.seal(user, body)
  const values = [revision, name, pages, page, bytes, JSON.stringify(encrypted.state), encrypted.data]
  if (current) {
    await db.execute(
      `UPDATE pdf_drafts SET revision=?,file_name=?,page_count=?,current_page=?,size_bytes=?,
       editor_state=?,pdf_data=? WHERE user_id=? AND draft_id=?`,
      [...values, ...key],
    )
  } else {
    await db.execute(
      `INSERT INTO pdf_drafts (user_id,draft_id,revision,file_name,page_count,current_page,
       size_bytes,editor_state,pdf_data) VALUES (?,?,?,?,?,?,?,?,?)`,
      [...key, ...values],
    )
  }
  const [[saved]] = await db.execute(
    'SELECT JSON_STORAGE_SIZE(editor_state) AS extra FROM pdf_drafts WHERE user_id=? AND draft_id=?',
    key,
  )
  if (Number(usage.used) + bytes + Number(saved.extra) > security.quotaBytes)
    throw new ApiError(413, '云草稿容量或数量已达上限，请清理草稿后重试')
  return { ok: true }
}
