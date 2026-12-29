function newer(version, current) {
  if (typeof version !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version))
    throw Error('invalid version')
  const parts = current.split('.').map(Number)
  for (const [index, n] of version.split('.').map(Number).entries()) {
    if (n !== parts[index]) return n > parts[index]
  }
  return false
}

function downloadUrl(version) {
  return (
    'https://github.com/qixiangkang1215/customPDF/blob/main/release/' +
    encodeURIComponent('纸屿 PDF-' + version + '-win-x64.7z') +
    '?raw=true'
  )
}

function releaseInfo({ version, notes, url }, current) {
  const available = newer(version, current)
  const result = { online: true, version, notes, available, url: '' }
  if (!available || !url) return result
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || url.length > 2048)
    throw Error('invalid download link')
  const digest = /^#sha256=([a-f0-9]{64})$/.exec(parsed.hash)
  if (digest) parsed.hash = ''
  result.url = parsed.href
  if (result.url === downloadUrl(version)) {
    // The published 1.0.2 record predates checksums. Pin its Git LFS object ID.
    result.sha256 =
      version === '1.0.2'
        ? '78f84e97a71ef810d44ef6b1a3371a5ecdae18d3ad3795c1a589834af29ac854'
        : digest?.[1]
  }
  return result
}
module.exports = { newer, downloadUrl, releaseInfo }
