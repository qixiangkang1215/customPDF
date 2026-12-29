// Opt-in integration test. Keep all API requests on one connection and roll
// back the outer transaction, including any newly issued login sessions.
import assert from 'node:assert/strict'
import { randomUUID, randomBytes, createHash } from 'node:crypto'
import { api, expireSessions } from './api.mjs'
import { openPool } from './db.mjs'
import { readFileSync } from 'node:fs'
import { draftCipher } from './draft-crypto.mjs'
import { policy } from './limits.mjs'
import { migrateDrafts } from './draft-admin.mjs'

const pool = openPool()
const db = await pool.getConnection()
const scoped = {
  query: db.query.bind(db),
  execute: db.execute.bind(db),
  getConnection: async () => ({
    execute: db.execute.bind(db),
    query: db.query.bind(db),
    beginTransaction: () => db.query('SAVEPOINT api_call'),
    commit: () => db.query('RELEASE SAVEPOINT api_call'),
    rollback: () => db.query('ROLLBACK TO SAVEPOINT api_call'),
    release() {},
  }),
}
const logs = []
const security = { ...policy({}), trustProxy: true, cipher: draftCipher(randomBytes(32)) }
const testIP = '2001:db8:1::' + randomBytes(2).readUInt16BE().toString(16) + ':1'
const server = api(scoped, (level, line) => logs.push(level + ' ' + line), security)
const username = 'qa_' + randomUUID().slice(0, 18)
const password = randomUUID()
async function request(method, route, expected, data, token) {
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + route, {
    method,
    headers: {
      'Content-Type': Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json',
      'X-Real-IP': testIP,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
  })
  assert.equal(response.status, expected, method + ' ' + route)
  if (expected === 429) assert(Number(response.headers.get('retry-after')) > 0)
  if (response.headers.get('content-type') === 'application/octet-stream')
    return Buffer.from(await response.arrayBuffer())
  return response.json()
}
try {
  await db.beginTransaction()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  await request('GET', 'health?secret=' + password, 200)
  await request('GET', 'unknown/' + password, 404)
  const { version } = await request('GET', 'releases/latest', 200)
  await request('GET', 'me', 401)
  const one = await request('POST', 'auth/register', 200, { username, password })
  await request('POST', 'auth/register', 409, { username, password })
  const two = await request('POST', 'auth/login', 200, { username, password })
  const [active] = await db.execute(
    `SELECT s.token_hash AS hash FROM user_sessions s
     JOIN login_logs l ON l.session_hash=s.token_hash AND l.user_id=s.user_id
     WHERE s.user_id=? ORDER BY l.id`,
    [one.user.id],
  )
  assert.equal(active.length, 2)
  for (const [index, login] of [one, two].entries()) {
    const value = active[index].hash
    assert.ok(typeof value === 'string' && /^[0-9a-f]{64}$/.test(value))
    assert.ok(value === createHash('sha256').update(login.token).digest('hex'))
  }
  const file = { id: randomUUID(), name: '测试_%资料.PDF', bytes: 400, pages: 3 }
  const files = async (suffix = '', token = one.token) =>
    (await request('GET', 'files' + suffix, 200, undefined, token)).files
  const mutate = (method, route, data, token = one.token, status = 200) =>
    request(method, 'files' + route, status, data, token)
  await request('GET', 'files', 401)
  await mutate('POST', '/open', { ...file, name: 'D:/test.pdf' }, one.token, 400)
  await mutate('POST', '/open', file)
  await mutate('PUT', '/favorite', { id: file.id, star: true })
  await mutate('POST', '/edit', { id: file.id })
  await mutate('POST', '/open', file)
  assert.equal((await files('?view=recent')).length, 1)
  assert.equal((await files('?view=edited'))[0].edits, 1)
  assert.equal((await files('?view=favorites&q=' + encodeURIComponent('_%资料.pdf')))[0].name, file.name)
  assert.equal((await files('?q=%25%25')).length, 0)
  const another = await request('POST', 'auth/register', 200, { username: username + '2', password })
  security.registrations = 2
  await request('POST', 'auth/register', 429, { username: username + '3', password })
  security.registrations = 10
  const pdf = readFileSync(new URL('../public/sample1.pdf', import.meta.url))
  const draft = {
    ...file,
    id: randomUUID(),
    revision: randomUUID(),
    page: 1,
    bytes: pdf.length,
    state: { zoom: 1.2, fileId: file.id },
  }
  const pack = (info) => Buffer.concat([Buffer.from(JSON.stringify(info) + '\n'), pdf])
  const content = 'drafts/content?id=' + draft.id
  await request('PUT', 'drafts', 401, pack(draft))
  await request('PUT', 'drafts', 400, pack({ ...draft, page: 5 }), one.token)
  await request('PUT', 'drafts', 200, pack(draft), one.token)
  const [[stored]] = await db.execute(
    'SELECT pdf_data,editor_state FROM pdf_drafts WHERE user_id=? AND draft_id=?',
    [one.user.id, draft.id],
  )
  assert(!stored.pdf_data.equals(pdf) && stored.pdf_data.length === pdf.length)
  assert.equal(stored.editor_state.zoom, undefined)
  assert.equal(stored.editor_state.format, 'aes-256-gcm-v1')
  // Exercise the old on-disk format only on the uncommitted fixture.
  await db.execute('UPDATE pdf_drafts SET editor_state=?,pdf_data=? WHERE user_id=? AND draft_id=?', [
    JSON.stringify(draft.state),
    pdf,
    one.user.id,
    draft.id,
  ])
  const fixture = {
    execute: (sql, args) =>
      sql.startsWith('SELECT user_id,draft_id FROM pdf_drafts')
        ? db.execute('SELECT user_id,draft_id FROM pdf_drafts WHERE user_id=?', [one.user.id])
        : db.execute(sql, args),
  }
  assert.deepEqual(await migrateDrafts(fixture, security.cipher, true), { verified: 1, converted: 1 })
  assert.deepEqual(await migrateDrafts(fixture, security.cipher), { verified: 1, converted: 0 })
  const secondDraft = { ...draft, id: randomUUID(), revision: randomUUID() }
  security.maxDrafts = 1
  await request('PUT', 'drafts', 413, pack(secondDraft), one.token)
  security.maxDrafts = 100
  security.quotaBytes = pdf.length * 2
  await request('PUT', 'drafts', 413, pack(secondDraft), one.token)
  security.quotaBytes = pdf.length
  await request(
    'PUT',
    'drafts',
    413,
    pack({ ...draft, base: draft.revision, revision: randomUUID() }),
    one.token,
  )
  security.quotaBytes = pdf.length + 1024
  await request('PUT', 'drafts', 200, pack(draft), one.token)
  assert.deepEqual((await request('GET', 'drafts', 200, undefined, another.token)).drafts, [])
  await request('GET', content, 404, undefined, another.token)
  await request('DELETE', 'drafts', 200, { id: draft.id, revision: draft.revision }, another.token)
  const update = { ...draft, base: draft.revision, revision: randomUUID(), page: 2 }
  await request('PUT', 'drafts', 200, pack(update), two.token)
  await request('PUT', 'drafts', 409, pack({ ...update, revision: randomUUID() }), one.token)
  await request('DELETE', 'drafts', 409, { id: draft.id, revision: draft.revision }, one.token)
  const list = (await request('GET', 'drafts', 200, undefined, one.token)).drafts
  assert.equal(list.length, 1)
  assert.equal(list[0].page, 2)
  assert.equal(list[0].data, undefined)
  const saved = await request('GET', content, 200, undefined, one.token)
  const split = saved.indexOf(10)
  assert.deepEqual(JSON.parse(saved.toString('utf8', 0, split)).state, draft.state)
  assert.ok(saved.subarray(split + 1).equals(pdf))
  security.quotaBytes = policy({}).quotaBytes
  await request('DELETE', 'drafts', 200, { id: draft.id, revision: update.revision }, one.token)
  await request('GET', content, 404, undefined, two.token)
  console.log('Verified MySQL draft bytes, state, account isolation, revision checks and deletion')
  assert.deepEqual(await files('', another.token), [])
  await mutate('POST', '/edit', { id: file.id }, another.token, 400)
  await mutate('DELETE', '', { id: file.id }, another.token)
  assert.equal((await files()).length, 1)
  await mutate('POST', '/import', { ...file, id: 'sample0', time: Date.now(), star: false })
  assert.equal((await files()).length, 2)
  await mutate('DELETE', '/history', {})
  assert.equal((await files()).length, 1)
  assert.equal((await files('?view=edited')).length, 0)
  await mutate('PUT', '/favorite', { id: file.id, star: false })
  assert.deepEqual(await files(), [])
  await mutate('POST', '/open', file)
  await request('PUT', 'me/profile', 400, { name: '', color: 9 }, one.token)
  await request('PUT', 'me/profile', 200, { name: '测试资料', color: 3 }, one.token)
  await request(
    'PATCH',
    'me/preferences',
    200,
    { mode: 'parse', keep: false, skippedVersion: version },
    two.token,
  )
  const { user } = await request('GET', 'me', 200, undefined, one.token)
  assert.equal(user.name, '测试资料')
  assert.equal(user.mode, 'parse')
  assert.equal(user.keep, false)
  assert.deepEqual(await files(), [])
  assert.equal((await mutate('POST', '/open', file)).recorded, false)
  assert.deepEqual(await files(), [])
  assert.equal(user.skippedVersion, version)
  assert.equal(user.password_hash, undefined)
  const changed = await request(
    'PUT',
    'me/password',
    200,
    { oldPassword: password, password: randomUUID() },
    two.token,
  )
  await request('GET', 'me', 401, undefined, one.token)
  await request('GET', 'me', 401, undefined, two.token)
  await request('POST', 'auth/login', 403, { username, password })
  await request('POST', 'auth/logout', 200, {}, changed.token)
  await request('GET', 'me', 401, undefined, changed.token)
  const [audit] = await db.execute(
    'SELECT login_status,ip_address,logout_at,end_reason,session_hash FROM login_logs WHERE user_id=? ORDER BY id',
    [one.user.id],
  )
  assert.equal(audit.length, 3)
  assert.deepEqual(
    audit.map((a) => a.login_status),
    ['success', 'success', 'failed'],
  )
  assert.deepEqual(
    audit.map((a) => a.end_reason),
    ['password_changed', 'logout', null],
  )
  assert.ok(audit[0].logout_at && audit[1].logout_at && !audit[2].logout_at)
  assert.ok(audit.every((a) => a.ip_address === testIP && a.session_hash === null))
  const history = await request('GET', 'me/login-logs', 200, undefined, another.token)
  assert.equal(history.logs.length, 1)
  assert.equal(history.logs[0].username, username + '2')
  // Emulate a disconnected client whose session has reached its expiry time.
  const expired = randomBytes(32).toString('hex')
  await db.execute(
    'INSERT INTO user_sessions(token_hash,user_id,expires_at) VALUES (?,?,NOW()-INTERVAL 1 MINUTE)',
    [expired, another.user.id],
  )
  await db.execute(
    "INSERT INTO login_logs(user_id,username,session_hash,ip_address,login_status,login_at) VALUES (?,?,?,'127.0.0.1','success',NOW()-INTERVAL 8 DAY)",
    [another.user.id, username + '2', expired],
  )
  await expireSessions(scoped)
  const ended = await request('GET', 'me/login-logs', 200, undefined, another.token)
  assert.equal(ended.logs[1].endReason, 'expired')
  assert.ok(ended.logs[1].logoutTime)
  await request('GET', 'me', 401, undefined, changed.token)
  assert.match(logs[0], /^INFO .*GET \/api\/v1\/health 200 [\d.]+ms$/)
  assert.match(logs[1], /^WARN .*GET <未知路径> 404 /)
  assert.match(logs.at(-1), /^WARN .*GET \/api\/v1\/me 401 /)
  for (let i = 0; i < 5; i++)
    await db.execute(
      "INSERT INTO login_logs (user_id,username,ip_address,login_status) VALUES (?,?,?,'failed')",
      [another.user.id, username + '2', testIP],
    )
  await request('POST', 'auth/login', 429, { username: username.toUpperCase() + '2', password })
  console.log('Verified encrypted drafts, quota rollback, registration and account lockout')
  for (const secret of [
    username,
    password,
    one.token,
    two.token,
    changed.token,
    '测试资料',
    file.name,
    '%25%25',
  ]) {
    assert.ok(
      logs.every((line) => !line.includes(secret)),
      'Private data in API logs',
    )
  }
  if (process.env.TEST_LIBRARY_UI === '1') {
    const { checkLibrary } = await import('../tests/library.mjs')
    const { checkDrafts } = await import('../tests/drafts.mjs')
    await checkDrafts('http://127.0.0.1:' + server.address().port + '/api/v1', username, password)
    const testName = username + 'gui'
    await checkLibrary('http://127.0.0.1:' + server.address().port + '/api/v1', testName, password)
    const [sessions] = await db.execute(
      'SELECT end_reason FROM login_logs WHERE username=? ORDER BY id',
      [testName],
    )
    assert.deepEqual(
      sessions.map((row) => row.end_reason),
      ['logout', 'logout'],
    )
  }
} finally {
  server.close()
  try {
    await db.rollback()
    const [rows] = await db.execute('SELECT id FROM users WHERE username=?', [username])
    assert.equal(rows.length, 0)
    const [auditRows] = await db.execute('SELECT id FROM login_logs WHERE username IN (?,?,?,?,?)', [
      username,
      username + 'one',
      username + 'two',
      username + '2',
      username + 'gui',
    ])
    assert.equal(auditRows.length, 0)
  } finally {
    db.release()
    await pool.end()
  }
}
console.log('MySQL API checks passed, transaction rolled back')
