import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { draftCipher } from './draft-crypto.mjs'
import { migrateDrafts } from './draft-admin.mjs'
import { accountDelay, clientIP, policy, rateLimits } from './limits.mjs'
import { api } from './api.mjs'

const cipher = draftCipher(randomBytes(32))
const data = Buffer.from('%PDF-1.7\n草稿正文')
const row = {
  id: 'draft-1',
  revision: 'revision-1',
  name: '文档.pdf',
  page: 1,
  pages: 2,
  bytes: data.length,
  data,
  state: { zoom: 1.2, pending: { text: '未确认的文字' } },
  time: 123,
}

test('authenticated draft storage preserves the original wire data and rejects mismatches', () => {
  const a = cipher.seal('owner', row)
  const b = cipher.seal('owner', row)
  assert.equal(a.data.length, data.length)
  assert.notDeepEqual(a.data, data)
  assert.notDeepEqual(a.data, b.data)
  assert(!JSON.stringify(a.state).includes(row.state.pending.text))
  const stored = { ...row, ...a }
  assert.deepEqual(cipher.open('owner', stored), { data, state: row.state })
  assert.throws(() => cipher.open('other', stored))
  assert.throws(() => cipher.open('owner', { ...stored, revision: 'wrong' }))
  assert.throws(() => cipher.open('owner', { ...stored, data: b.data }))
  assert.throws(() => cipher.open('owner', { ...stored, state: b.state }))
  assert.throws(() => cipher.open('owner', row))
  assert.throws(() => draftCipher(randomBytes(32)).open('owner', stored))
  assert.throws(() => draftCipher(randomBytes(31)))
})

test('offline migration verifies the round trip and is safe to run twice', async () => {
  let stored = row
  const db = {
    async execute(sql, args) {
      if (sql.startsWith('SELECT user_id')) return [[{ user_id: 'owner', draft_id: row.id }]]
      if (sql.startsWith('SELECT')) return [[stored]]
      assert.match(sql, /saved_at=saved_at/)
      stored = { ...stored, state: JSON.parse(args[0]), data: args[1] }
    },
  }
  await assert.rejects(migrateDrafts(db, cipher))
  assert.deepEqual(await migrateDrafts(db, cipher, true), { verified: 1, converted: 1 })
  assert.deepEqual(await migrateDrafts(db, cipher, true), { verified: 1, converted: 0 })
  await assert.rejects(migrateDrafts(db, draftCipher(randomBytes(32)), true))
  assert.deepEqual(cipher.open('owner', stored), { data, state: row.state })
})

test('proxy address requires an explicit local trust boundary and a single IP', () => {
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-real-ip': '192.0.2.2' } }
  assert.equal(clientIP(req, false), '127.0.0.1')
  assert.equal(clientIP(req, true), '192.0.2.2')
  req.socket.remoteAddress = '192.0.2.3'
  assert.equal(clientIP(req, true), '192.0.2.3')
  req.socket.remoteAddress = '127.0.0.1'
  req.headers['x-real-ip'] = '192.0.2.2,192.0.2.4'
  assert.equal(clientIP(req, true), '127.0.0.1')
  delete req.headers['x-real-ip']
  assert.equal(clientIP(req, true), '127.0.0.1')
  assert.throws(() => policy({ DRAFT_QUOTA_MIB: '0' }))
})

test('sliding IP windows separate login and registration', () => {
  let now = 0
  const limits = rateLimits(() => now)
  for (let i = 0; i < 10; i++) assert.equal(limits.consume('ip', true), 0)
  assert.equal(limits.consume('ip', true), 3600)
  assert.equal(limits.consume('other', true), 0)
  for (let i = 0; i < 30; i++) assert.equal(limits.consume('ip', false), 0)
  assert.equal(limits.consume('ip', false), 60)
  now = 60000
  limits.cleanup()
  assert.equal(limits.consume('ip', false), 0)
  assert.equal(limits.consume('ip', true), 3540)
  now = 3600000
  assert.equal(limits.consume('ip', true), 0)
})

test('account lock is time bounded and a prior success breaks a sequence', async () => {
  const records = [880, 890, 900, 910, 920].map((age) => ({ login_status: 'failed', age }))
  const db = { execute: async () => [records] }
  assert.equal(await accountDelay(db, 'user'), 20)
  records[0].age = 900
  assert.equal(await accountDelay(db, 'user'), 0)
  records[0].age = 880
  records[2].login_status = 'success'
  assert.equal(await accountDelay(db, 'user'), 0)
})

test('HTTP registration cap returns a retry delay before any user insert', async (t) => {
  const pool = { execute: async () => [[{ total: 3, retry: 60 }]] }
  const server = api(pool, () => {}, { ...policy({}), cipher })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'fixture' }),
  })
  assert.equal(res.status, 429)
  assert.equal(res.headers.get('Retry-After'), '60')
})
