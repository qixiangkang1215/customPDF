import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const directory = join(import.meta.dirname, 'logs')
let warned = false

export function errorCode(error) {
  const code = error?.code || error?.name
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(code) ? code : 'UNKNOWN'
}

export function log(level, message) {
  const now = new Date()
  const time = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 23)
    .replace('T', ' ')
  const line = `${time} [${level}] [pid=${process.pid}] ${message}`
  console.log(line)
  try {
    mkdirSync(directory, { recursive: true })
    appendFileSync(join(directory, 'api-' + time.slice(0, 10) + '.log'), line + '\n')
    warned = false
  } catch (error) {
    if (!warned) console.error('写入 API 日志失败', errorCode(error))
    warned = true
  }
}
