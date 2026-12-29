// Opt in from the transactional MySQL integration suite so no test account persists.
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import path from 'node:path'

export async function checkLibrary(url, username, password) {
  const exe = process.env.TEST_EXE
  const root = path.resolve(import.meta.dirname, '..')
  const app = await _electron.launch({
    env: { ...process.env, ZHIYU_API_URL: url },
    args: [...(exe ? [] : [root]), '--user-data-dir=' + path.join(root, 'tmp/library-' + Date.now())],
    executablePath: exe,
    timeout: 20000,
  })
  const p = await app.firstWindow()
  p.setDefaultTimeout(12000)
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const field = (name, value) => p.getByLabel(name, { exact: true }).fill(value)
  try {
    await click('创建账号')
    await field('账号', username)
    await field('密码', password)
    await field('确认密码', password)
    await click('注册并登录')
    await p.locator('.hero').waitFor()
    await p.locator('input[type=file]').setInputFiles(path.join(root, 'public/sample1.pdf'))
    await click('插入空白页')
    await p.locator('.busy').waitFor({ state: 'hidden' })
    await p.getByTitle('返回工作台', { exact: true }).click()
    await click('放弃编辑并返回')
    await click('最近编辑')
    await p
      .locator('.entry')
      .filter({ hasText: 'sample1.pdf' })
      .getByTitle('收藏', { exact: true })
      .click()
    await click('个人中心')
    await click('退出登录')
    await click('确认退出')
    await field('账号', username)
    await field('密码', password)
    await click('登录')
    await click('我的收藏')
    await p.getByPlaceholder('搜索文件…').fill('sample1')
    await p.locator('.entry').filter({ hasText: 'sample1.pdf' }).waitFor()
    const result = await p.evaluate(() =>
      window.desktop.library('list', { view: 'edited', q: 'SAMPLE1' }),
    )
    assert.equal(result.files.length, 1)
    assert.equal(result.files[0].edits, 1)
    assert.equal(result.files[0].star, true)
    await click('个人中心')
    await click('登录记录')
    await p.locator('.loginHistory').getByText('已退出').waitFor()
    assert.equal(await p.locator('.loginHistory tbody tr').count(), 2)
    await p.screenshot({ path: path.join(root, 'tmp/library-audit.png') })
    const closed = app.waitForEvent('close', { timeout: 10000 })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await click('确认退出')
    await closed
    console.log('Verified desktop edit, favorite, search, login history, logout and window shutdown')
  } finally {
    await app.close().catch(() => {})
  }
}
