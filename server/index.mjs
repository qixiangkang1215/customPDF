import { openPool } from './db.mjs'
import { api } from './api.mjs'
import { errorCode, log } from './logger.mjs'
import { readKey } from './draft-crypto.mjs'
import { policy } from './limits.mjs'

const embedded = !!process.parentPort
const port = embedded ? 0 : Number(process.env.PORT || 17327)
let pool, server
let stopping = false
let phase = '读取草稿密钥，请检查 DRAFT_KEY_FILE'

function failed(error) {
  const reason = error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用` : phase
  log('ERROR', `启动失败，${reason} ${errorCode(error)}`)
  process.exitCode = 1
  shutdown()
}

function shutdown() {
  if (stopping) return
  stopping = true
  if (server) server.close(() => pool.end())
  else pool?.end()
  if (embedded) process.parentPort.removeListener('message', handleMessage)
  log('INFO', '正在关闭纸屿 API')
}
function handleMessage({ data }) {
  if (data === 'stop') shutdown()
}

process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
process.parentPort?.on('message', handleMessage)

log('INFO', `正在启动纸屿 API（${embedded ? '客户端自动启动' : '独立运行'}）Node ${process.version}`)
try {
  const cipher = readKey()
  phase = '数据库配置加载失败'
  pool = openPool()
  phase = '数据库草稿检查失败，请检查连接、密钥和迁移状态'
  await cipher.checkDatabase(pool)
  phase = '安全参数配置错误'
  server = api(pool, log, { ...policy(), cipher })
  phase = '监听失败'
  server.on('error', failed)
  server.listen(port, '127.0.0.1', async () => {
    const base = 'http://127.0.0.1:' + server.address().port + '/api/v1'
    log('INFO', '服务已监听 ' + base)
    if (embedded) process.parentPort.postMessage(base)
    const start = performance.now()
    try {
      await pool.query('SELECT 1')
      log('INFO', `MySQL 连接正常 ${(performance.now() - start).toFixed(1)}ms`)
    } catch (error) {
      log('ERROR', 'MySQL 连接检查失败 ' + errorCode(error))
    }
  })
} catch (error) {
  failed(error)
}
