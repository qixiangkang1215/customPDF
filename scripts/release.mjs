import { execFileSync } from 'node:child_process'

export function nextVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('需要三段数字版本号')
  const parts = version.split('.').map(Number)
  parts[2]++
  if (parts.some((n) => n > 65535)) throw Error('超出 Windows 版本号范围')
  return parts.join('.')
}

export function releaseNotes(args, previousArchive) {
  const lines = []
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] !== '--notes' || !args[i + 1]?.trim() || args[i + 1].startsWith('--'))
      throw Error('请用 --notes "升级内容" 指定本版说明，可重复传入')
    lines.push(...args[i + 1].split(/\r?\n/))
  }
  if (!lines.length) {
    const git = (...params) => execFileSync('git', params, { encoding: 'utf8' }).trim()
    const last = git('log', '-1', '--format=%H', '--', previousArchive)
    if (last) lines.push(...git('log', '--no-merges', '--format=%s', last + '..HEAD').split('\n'))
  }
  const notes = [...new Set(lines.map((line) => line.trim()).filter(Boolean))].join('\n')
  if (!notes) throw Error('没有新的提交说明，请使用 npm run package -- --notes "本次升级内容"')
  if (Buffer.byteLength(notes) > 65535) throw Error('升级内容超出数据库容量')
  return notes
}

export function publicationSql({ version, notes, url, sha256 }) {
  // Only add the digest after packaging. The embedded updates.json is part of the archive.
  if (!/^[a-f0-9]{64}$/.test(sha256) || url.includes('#')) throw Error('无效的发布校验信息')
  url += '#sha256=' + sha256
  const sqlText = (text) => 'CONVERT(0x' + Buffer.from(text).toString('hex') + ' USING utf8mb4)'
  return `-- Verify the download before publishing v${version} to existing clients.
INSERT INTO zhiyu_pdf.app_versions (version, notes, url, published_at)
VALUES ('${version}', ${sqlText(notes)}, ${sqlText(url)}, NOW());
`
}
