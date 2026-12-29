import mysql from 'mysql2/promise'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

function config() {
  const env = process.env
  if (env.DB_SOCKET || env.DB_HOST) {
    if (!env.DB_USER || !env.DB_PASSWORD) throw Error('Missing DB_USER or DB_PASSWORD')
    const credentials = {
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME || 'zhiyu_pdf',
    }
    if (env.DB_SOCKET) {
      if (!path.isAbsolute(env.DB_SOCKET) || env.DB_HOST) throw Error('Invalid DB_SOCKET configuration')
      return { ...credentials, socketPath: env.DB_SOCKET }
    }
    return {
      ...credentials,
      host: env.DB_HOST,
      port: Number(env.DB_PORT || 3306),
      ssl: {
        ca: env.DB_CA_FILE ? readFileSync(env.DB_CA_FILE) : undefined,
        rejectUnauthorized: true,
        verifyIdentity: true,
      },
    }
  }
  const privateFile = (name) => readFileSync(new URL('./.private/' + name, import.meta.url), 'utf8')
  const { host, user, database, passwordDpapi } = JSON.parse(privateFile('database.json'))
  const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const password = execFileSync(
    ps,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Add-Type -AssemblyName System.Security; $data=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($data,$null,"CurrentUser")))',
    ],
    {
      input: Buffer.from(passwordDpapi, 'hex').toString('base64'),
      windowsHide: true,
      encoding: 'utf8',
      timeout: 10000,
    },
  )
  if (!password) throw Error('Unable to unlock database credentials')
  // The MySQL auto-generated certificate does not contain the IP as a DNS name.
  return {
    host,
    user,
    database,
    password,
    ssl: { ca: privateFile('mysql.pem'), rejectUnauthorized: true, verifyIdentity: false },
  }
}

export function openPool() {
  return mysql.createPool({
    ...config(),
    charset: 'utf8mb4',
    connectTimeout: 7000,
    connectionLimit: 6,
    queueLimit: 24,
    enableKeepAlive: true,
    timezone: 'Z',
  })
}

export async function transaction(pool, fn) {
  const db = await pool.getConnection()
  try {
    await db.beginTransaction()
    const result = await fn(db)
    await db.commit()
    return result
  } catch (error) {
    await db.rollback()
    throw error
  } finally {
    db.release()
  }
}
