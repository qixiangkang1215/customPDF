export const filePaths = [
  '/files',
  '/files/open',
  '/files/edit',
  '/files/favorite',
  '/files/history',
  '/files/import',
].map((p) => '/api/v1' + p)

const views = new Map([
  ['all', '1'],
  ['recent', 'last_opened_at IS NOT NULL'],
  ['favorites', 'is_favorite=1'],
  ['edited', 'last_edited_at IS NOT NULL'],
])

export async function clearHistory(db, id) {
  await db.execute('DELETE FROM pdf_files WHERE user_id=? AND is_favorite=0', [id])
  await db.execute(
    'UPDATE pdf_files SET last_opened_at=NULL,last_edited_at=NULL,edit_count=0 WHERE user_id=?',
    [id],
  )
}

export const validId = (value) =>
  typeof value === 'string' &&
  /^(?:sample[0-2]|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(value)
export function checkFile(body, check) {
  const { name, bytes, pages } = body
  check(
    typeof name === 'string' &&
      name.length <= 255 &&
      !/[\\/:\x00-\x1f]/.test(name) &&
      /\.pdf$/i.test(name),
    '需要 PDF 文件名，不能包含路径',
  )
  check(
    Number.isSafeInteger(bytes) &&
      bytes >= 0 &&
      Number.isInteger(pages) &&
      pages > 0 &&
      pages <= 4294967295,
    '文件大小或页数无效',
  )
}

export async function fileAction(db, user, action, body, params, check) {
  if (action === 'GET /files') {
    const view = params.get('view') || 'all'
    const q = (params.get('q') || '').trim()
    const offset = Number(params.get('offset') || 0)
    check(
      views.has(view) && q.length <= 255 && Number.isSafeInteger(offset) && offset >= 0,
      '筛选条件无效',
    )
    const order = view === 'edited' ? 'last_edited_at' : 'last_opened_at'
    // Only constant expressions selected from the allowlist enter SQL. LOCATE treats % and _ literally.
    const [rows] = await db.query(
      `SELECT file_id AS id,file_name AS name,size_bytes AS bytes,page_count AS pages,
      COALESCE(UNIX_TIMESTAMP(last_opened_at)*1000,0) AS time, is_favorite AS star,
      COALESCE(UNIX_TIMESTAMP(last_edited_at)*1000,0) AS edited,edit_count AS edits
      FROM pdf_files WHERE user_id=? AND ${views.get(view)} AND LOCATE(?,file_name)>0
      ORDER BY ${order} DESC,file_id LIMIT 201 OFFSET ?`,
      [user, q, offset],
    )
    return {
      files: rows
        .slice(0, 200)
        .map((r) => ({ ...r, star: !!r.star, time: Number(r.time), edited: Number(r.edited) })),
      more: rows.length > 200,
    }
  }
  if (action === 'DELETE /files/history') {
    await clearHistory(db, user)
    return { ok: true }
  }
  const { id, name, bytes, pages, star } = body
  check(validId(id), '文件标识无效')
  const key = [user, id]
  if (action === 'DELETE /files') {
    await db.execute('DELETE FROM pdf_files WHERE user_id=? AND file_id=?', key)
    return { ok: true }
  }
  const [[prefs]] = await db.execute(
    'SELECT remember_recent AS keep FROM user_preferences WHERE user_id=?',
    [user],
  )
  if (action === 'POST /files/open') {
    checkFile(body, check)
    if (!prefs.keep) return { recorded: false }
    await db.execute(
      `INSERT INTO pdf_files (user_id,file_id,file_name,size_bytes,page_count,last_opened_at)
      VALUES (?,?,?,?,?,NOW(3)) ON DUPLICATE KEY UPDATE file_name=?,size_bytes=?,page_count=?,last_opened_at=NOW(3)`,
      [...key, name, bytes, pages, name, bytes, pages],
    )
  } else if (action === 'POST /files/edit') {
    if (!prefs.keep) return { recorded: false }
    const [updated] = await db.execute(
      'UPDATE pdf_files SET last_edited_at=NOW(3),edit_count=edit_count+1 WHERE user_id=? AND file_id=?',
      key,
    )
    check(updated.affectedRows === 1, '请先打开文件')
  } else if (action === 'PUT /files/favorite') {
    check(typeof star === 'boolean', '收藏状态无效')
    if (star) {
      if (name !== undefined) {
        checkFile(body, check)
        await db.execute(
          `INSERT INTO pdf_files (user_id,file_id,file_name,size_bytes,page_count,is_favorite)
          VALUES (?,?,?,?,?,1) ON DUPLICATE KEY UPDATE is_favorite=1`,
          [...key, name, bytes, pages],
        )
      } else {
        const [updated] = await db.execute(
          'UPDATE pdf_files SET is_favorite=1 WHERE user_id=? AND file_id=?',
          key,
        )
        check(updated.affectedRows === 1, '文件记录不存在')
      }
    } else {
      await db.execute(
        'DELETE FROM pdf_files WHERE user_id=? AND file_id=? AND last_opened_at IS NULL',
        key,
      )
      await db.execute('UPDATE pdf_files SET is_favorite=0 WHERE user_id=? AND file_id=?', key)
    }
  } else if (action === 'POST /files/import') {
    checkFile(body, check)
    check(
      typeof star === 'boolean' &&
        Number.isSafeInteger(body.time) &&
        body.time >= 0 &&
        body.time <= Date.now() + 86400000,
      '旧记录无效',
    )
    if (!star && (!prefs.keep || !body.time)) return { recorded: false }
    await db.execute(
      `INSERT INTO pdf_files(user_id,file_id,file_name,size_bytes,page_count,is_favorite,last_opened_at)
      VALUES(?,?,?,?,?,?,FROM_UNIXTIME(?)) ON DUPLICATE KEY UPDATE file_id=file_id`,
      [...key, name, bytes, pages, star, prefs.keep && body.time ? body.time / 1000 : null],
    )
  } else check(false, '不支持的文件操作')
  return { ok: true }
}
