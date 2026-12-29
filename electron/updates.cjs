function newer(version, current) {
  if (typeof version !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version))
    throw Error('invalid version')
  const parts = current.split('.').map(Number)
  for (const [index, n] of version.split('.').map(Number).entries()) {
    if (n !== parts[index]) return n > parts[index]
  }
  return false
}
module.exports = { newer }
