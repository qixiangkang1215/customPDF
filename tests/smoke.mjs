import { _electron } from 'playwright-core'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { fixture } from './mock-api.mjs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { PDFDocument, PDFName, rgb, StandardFonts } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { unzipSync } from 'fflate'
import updates from '../electron/updates.cjs'
const dir = path.resolve('tmp/test-' + Date.now())
mkdirSync(dir, { recursive: true })
const exe = process.env.TEST_EXE
const backend = await fixture(dir)
const launch = () =>
  _electron.launch({
    env: { ...process.env, ZHIYU_API_URL: backend.url },
    args: [...(exe ? [] : ['.']), '--user-data-dir=' + dir],
    executablePath: exe,
    timeout: 20000,
  })
const firstLaunch = await launch()
try {
  const login = await firstLaunch.firstWindow()
  login.setDefaultTimeout(8000)
  await login.getByLabel('账号', { exact: true }).fill('language-test')
  await login.getByLabel('界面语言').selectOption('en-US')
  await login.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
  assert.equal(await login.getByLabel('Username').inputValue(), 'language-test')
  await login.getByTitle('Close', { exact: true }).click()
  const closed = firstLaunch.waitForEvent('close', { timeout: 12000 })
  await login.getByRole('button', { name: 'Confirm' }).click()
  await closed
} finally {
  await firstLaunch.evaluate(({ app }) => app.exit(0)).catch(() => {})
}
const app = await launch()
const errors = []
const p = await app.firstWindow()
p.setDefaultTimeout(8000)
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e)
})
p.on('console', (m) => {
  if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 230))
})
const shot = async (name) => p.screenshot({ path: 'tmp/' + name + '.png' })
const btn = (name) => p.getByRole('button', { name, exact: true })
const click = (name) => btn(name).click()
async function logout() {
  await click('退出登录')
  await click('确认退出')
}
const title = (name) => p.getByTitle(name, { exact: true }).click()
const current = p.locator('.pageList > [aria-current="page"]')
const canvas = current.locator('.paper canvas').first()
async function atPage(page) {
  await p.waitForFunction((n) => document.querySelector('.num').value === String(n), page)
  assert.equal(await current.getAttribute('data-page'), String(page))
  if (await p.locator('.thumbs').count())
    assert.equal(await p.locator('.thumbs .current').innerText(), String(page))
  await canvas.waitFor()
}
async function scrollPreview(delta) {
  const area = await p.locator('.canvasArea').boundingBox()
  await p.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  await p.mouse.wheel(0, delta)
}
async function checkPreviewScroll(zoomed = false) {
  const area = p.locator('.canvasArea')
  const frame = await area.boundingBox()
  const viewportHeight = await p.evaluate(() => window.innerHeight)
  assert(frame.y + frame.height <= viewportHeight + 1, JSON.stringify({ frame, viewportHeight }))
  await p.mouse.move(frame.x + frame.width / 2, frame.y + frame.height * 0.7)
  await p.mouse.wheel(zoomed ? 3000 : 0, 12000)
  await atPage(4)
  await p.waitForFunction((horizontal) => {
    const panel = document.querySelector('.canvasArea')
    const page = panel.querySelector('[data-page="4"] .sheet').getBoundingClientRect()
    const box = panel.getBoundingClientRect()
    return (
      panel.scrollTop > 0 &&
      page.bottom <= box.top + panel.clientHeight + 1 &&
      (!horizontal || (panel.scrollLeft > 0 && page.right <= box.left + panel.clientWidth + 1))
    )
  }, zoomed)
  assert.deepEqual(await area.boundingBox(), frame)
  await p.mouse.wheel(zoomed ? -3000 : 0, -12000)
  await atPage(1)
  await p.waitForFunction(() => {
    const panel = document.querySelector('.canvasArea')
    return panel.scrollTop === 0 && panel.scrollLeft === 0
  })
}
const wait = async () => {
  await p.locator('.busy').waitFor({ state: 'hidden' })
  await canvas.waitFor()
}
const pick = async (name) => p.locator('.options button').filter({ hasText: name }).first().click()
async function output(label, name) {
  await app.evaluate(
    ({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ filePath: file, canceled: false })
    },
    path.join(dir, name),
  )
  await click(label)
  await wait()
  const file = path.join(dir, name)
  assert(existsSync(file), name + ' not exported')
  return readFileSync(file)
}
try {
  const field = (label, value) => p.getByLabel(label, { exact: true }).fill(value)
  async function register(username, password) {
    await click('创建账号')
    await field('账号', username)
    await field('密码', password)
    await field('确认密码', password)
    await click('注册并登录')
    await p.locator('.hero').waitFor()
  }
  await p.locator('.loginPage').waitFor()
  const language = p.locator('.languageSelect select')
  await btn('Sign in').waitFor()
  assert.equal(await p.locator('html').getAttribute('lang'), 'en-US')
  await shot('login-en')
  await language.selectOption('zh-TW')
  await btn('登入').waitFor()
  await language.selectOption('zh-CN')
  await shot('login')
  await title('关闭')
  await p.getByRole('dialog', { name: '退出纸屿 PDF？' }).waitFor()
  assert(await btn('取消').evaluate((button) => document.activeElement === button))
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await title('最小化')
  await promisify(execFile)(
    exe || createRequire(import.meta.url)('electron'),
    [...(exe ? [] : ['.']), '--user-data-dir=' + dir],
    { timeout: 10000, windowsHide: true },
  )
  assert(
    await app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows()
      return windows.length === 1 && windows[0].isVisible() && !windows[0].isMinimized()
    }),
  )
  console.log('second launch restored primary instance', dir)
  await register('paper-test', 'WindowTest123')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 680))
  await click('设置')
  await language.selectOption('zh-TW')
  await p.getByRole('combobox', { name: '介面語言' }).waitFor()
  await title('關閉視窗')
  await click('設定')
  await language.selectOption('en-US')
  await shot('settings-en')
  await title('Close dialog')
  await p.getByPlaceholder('Search files…').waitFor()
  await shot('home-en')
  await p.locator('.aboutButton').click()
  const online = backend.state.release
  backend.state.release = { error: '无法检查更新，请检查网络和 API 配置' }
  await click('Check for updates')
  await p.getByText('Cannot check for updates. Check your network and API settings.').waitFor()
  await p.getByText("What's new", { exact: true }).waitFor()
  assert((await p.locator('.releaseNotes').innerText()).trim().length > 0)
  await shot('offline-notes-en')
  backend.state.release = online
  await title('Close dialog')
  await p.locator('.entry .filename').first().click()
  await wait()
  await btn('Save draft').waitFor()
  await btn('Edit text').waitFor()
  await shot('editor-en')
  await title('Back to home')
  await click('Settings')
  await language.selectOption('zh-CN')
  await title('关闭窗口')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1320, 890))
  console.log('verified login and settings language switch, persistence and editor')
  await p.locator('.entry').first().getByTitle('收藏', { exact: true }).click()
  await click('个人中心')
  await field('昵称', '山野旅行者')
  await field('邮箱', 'test@example.com')
  await field('联系电话', '13800000000')
  await click('紫色')
  await click('保存资料')
  await p.getByText('个人资料已保存').waitFor()
  await shot('profile')
  await click('修改密码')
  await field('当前密码', 'WindowTest123')
  await field('新密码', 'WindowTest456')
  await field('确认新密码', 'WindowTest456')
  await click('更新密码')
  await p.getByText('密码已更新').waitFor()
  await click('退出登录')
  await p.getByRole('dialog', { name: '退出当前账号？' }).waitFor()
  await shot('logout-confirm')
  await click('取消')
  await logout()
  await register('second-user', 'WindowTest987')
  assert.equal(await p.getByTitle('取消收藏', { exact: true }).count(), 0)
  await click('个人中心')
  await logout()
  await field('账号', 'paper-test')
  await field('密码', 'WindowTest123')
  await click('登录')
  await p.getByText('账号或密码不正确').waitFor()
  await field('密码', 'WindowTest456')
  await click('登录')
  await p.getByText('山野旅行者').waitFor()
  await p.getByTitle('取消收藏', { exact: true }).click()
  assert(!readFileSync(path.join(dir, 'accounts.json'), 'utf8').includes('WindowTest'))
  await p.locator('.aboutButton').click()
  await click('检查更新')
  await p.getByText('已是最新版本').waitFor()
  const currentRelease = JSON.parse(readFileSync('updates.json', 'utf8'))
  await p.getByText('当前版本 v' + currentRelease.version).waitFor()
  assert.equal(await p.locator('.releaseNotes').innerText(), currentRelease.notes)
  await shot('version')
  await title('关闭窗口')
  console.log('verified registration, profile, password rotation, logout, account isolation and version')
  await p.locator('.hero').waitFor()
  console.log('home', dir)
  await shot('home')
  await title('关闭')
  await p.getByRole('dialog', { name: '退出纸屿 PDF？' }).waitFor()
  await shot('exit-confirm')
  await click('取消')
  await p.locator('.hero').waitFor()
  const controls = p.locator('.controls')
  const middle = controls.locator('button').nth(1)
  await controls.getByTitle('最大化').locator('rect').waitFor()
  await controls.screenshot({ path: path.join(dir, 'normal.png') })
  await middle.click()
  await controls.getByTitle('还原').locator('path').waitFor()
  assert(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()))
  await controls.screenshot({ path: path.join(dir, 'maximized.png') })
  await middle.click()
  await controls.getByTitle('最大化').waitFor()
  await title('最小化')
  await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win.isMinimized()) throw Error('未最小化')
    win.restore()
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
  await controls.getByTitle('还原').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
  await controls.getByTitle('最大化').waitFor()
  console.log('verified minimize, maximize and restore icons and native state changes')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1010, 690))
  await p.waitForTimeout(300)
  await shot('small')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1310, 880))
  await p.locator('.entry').nth(1).click()
  await wait()
  const inline = p.getByLabel('页面文字')
  const hit = (text) =>
    current
      .locator('.hit')
      .filter({ visible: true })
      .and(p.getByRole('button', { name: '编辑原文 ' + text }))
  const pageY = async (text) => {
    const box = await hit(text).boundingBox()
    const sheet = await canvas.boundingBox()
    return box.y - sheet.y
  }
  async function dragText(first, last, backward = false) {
    await hit(first).scrollIntoViewIfNeeded()
    const a = await hit(first).boundingBox(),
      b = await hit(last).boundingBox()
    const points = [
      [a.x + a.width * 0.33, a.y + a.height / 2],
      [b.x + b.width * 0.6, b.y + b.height / 2],
    ]
    if (backward) points.reverse()
    await p.mouse.move(...points[0])
    await p.mouse.down()
    await p.mouse.move(...points[1], { steps: 10 })
    await p.locator('.selectedText').nth(1).waitFor({ state: 'attached' })
    await p.mouse.up()
    const selected = await inline.evaluate((el) => ({
      before: el.value.slice(0, el.selectionStart),
      text: el.value.slice(el.selectionStart, el.selectionEnd),
      after: el.value.slice(el.selectionEnd),
      direction: el.selectionDirection,
      focused: el === document.activeElement,
    }))
    assert(selected.focused && selected.before.length && selected.after.length)
    assert.equal(selected.direction, backward ? 'backward' : 'forward')
    return selected
  }
  const upper = await pageY('01 第一天')
  const lower = await pageY('02 第二天')
  const budget = await pageY('03 预算')
  await hit('09:00').click()
  const longText =
    '09:00 在南站西门集合，乘坐山地列车前往白桦湖。抵达后沿着湖边步道继续前行，途中安排两次休息，最后到达松林营地。中午在湖边野餐，下午跟随向导穿过杉树林，沿山脊步道前往观景台。日落前回到营地，大家一起准备晚餐，整理第二天的装备。'
  await inline.fill(longText)
  await inline.evaluate(() => document.fonts.ready)
  const layout = await inline.evaluate((el) => ({
    text: new FormData(el.form).get('text'),
    height: el.clientHeight,
    line: parseFloat(getComputedStyle(el).lineHeight),
    width: el.clientWidth,
  }))
  console.log('wrap preview', layout)
  await p.locator('.flowPreview canvas').waitFor()
  await shot('wrapping')
  assert.equal(layout.text.replace(/\s/g, ''), longText.replace(/\s/g, ''))
  const rows = layout.text.split('\n')
  assert(rows.length >= 4)
  const delta = (rows.length - 1) * layout.line
  assert(layout.height >= layout.line * rows.length - 1)
  const checkLayout = async (offset) => {
    assert(Math.abs((await pageY('01 第一天')) - upper) < 1)
    assert(Math.abs((await pageY('02 第二天')) - lower - offset) < 1)
    assert(Math.abs((await pageY('03 预算')) - budget - offset) < 1)
  }
  await title('应用 (Enter)')
  await wait()
  for (const line of layout.text.split('\n')) await hit(line.trim()).waitFor()
  await shot('wrapped')
  await checkLayout(delta)
  await output('另存 PDF', 'wrapped.pdf')
  await title('返回工作台')
  await p.locator('input[type=file]').setInputFiles(path.join(dir, 'wrapped.pdf'))
  await wait()
  for (const line of layout.text.split('\n')) await hit(line.trim()).waitFor()
  await checkLayout(delta)
  const selected = await dragText(rows[0].trim(), rows[2].trim())
  assert(selected.text.includes(rows[1].trim()))
  await p.keyboard.insertText('跨行测试')
  assert.equal(await inline.inputValue(), selected.before + '跨行测试' + selected.after)
  await inline.press('Escape')
  const reversed = await dragText(rows[0].trim(), rows[2].trim(), true)
  assert.equal(reversed.text, selected.text)
  await inline.press('Backspace')
  assert.equal(await inline.inputValue(), selected.before + selected.after)
  await inline.press('Escape')
  await hit(rows[1].trim()).click()
  assert.equal((await inline.inputValue()).replace(/\s/g, ''), longText.replace(/\s/g, ''))
  await inline.fill('集合后出发。')
  await inline.press('Enter')
  await hit('集合后出发').waitFor()
  await checkLayout(0)
  await title('撤销')
  await hit('09:00').waitFor()
  await checkLayout(delta)
  console.log('verified paragraph expansion, contraction and undo')
  await hit('09:00').click()
  const numbered = (count) =>
    Array.from({ length: count }, (_, i) => '旅行记录第 ' + (i + 1) + ' 行，继续前往下一站。').join('\n')
  await inline.fill(numbered(26))
  await p.getByText('将新增 1 页').waitFor()
  await shot('pagination-preview')
  await inline.press('Escape')
  await checkLayout(delta)
  await hit('09:00').click()
  await inline.fill(numbered(26))
  await inline.press('Enter')
  await hit('旅行记录第 1 行').waitFor()
  assert.equal(await p.locator('.thumbs button').count(), 3)
  await title('下一页')
  await hit('旅行记录第 26 行').waitFor()
  await hit('02 第二天').waitFor()
  await hit('03 预算').waitFor()
  await shot('continuation')
  await title('下一页')
  await hit('行前准备').waitFor()
  await output('另存 PDF', 'pagination.pdf')
  await title('撤销')
  await hit('09:00').waitFor()
  assert.equal(await p.locator('.thumbs button').count(), 2)
  await checkLayout(delta)
  await title('重做')
  await wait()
  assert.equal(await p.locator('.thumbs button').count(), 3)
  await title('撤销')
  await hit('09:00').waitFor()
  console.log('verified automatic pagination, following content and original second page')
  await hit('09:00').click()
  await inline.fill(numbered(80))
  await p.getByText('将新增 2 页').waitFor()
  await inline.press('Enter')
  await hit('旅行记录第 1 行').waitFor()
  assert.equal(await p.locator('.thumbs button').count(), 4)
  await p.locator('.thumbs button').first().click()
  await scrollPreview(680)
  const secondPage = p.locator('[data-page="2"]')
  await secondPage.locator('canvas').first().waitFor()
  await p.waitForFunction(() => {
    const box = document.querySelector('.canvasArea').getBoundingClientRect()
    const first = document.querySelector('[data-page="1"]').getBoundingClientRect()
    const second = document.querySelector('[data-page="2"]').getBoundingClientRect()
    return first.bottom > box.top && second.top < box.bottom && first.bottom < second.top
  })
  await atPage(1)
  await shot('continuous')
  await secondPage.locator('.hit').first().click()
  await atPage(2)
  await inline.fill('第二页临时修改')
  await scrollPreview(12000)
  await atPage(4)
  assert.equal(await inline.inputValue(), '第二页临时修改')
  await p.keyboard.press('Enter')
  await hit('第二页临时修改').waitFor()
  await atPage(2)
  await title('撤销')
  await hit('旅行记录第 25 行').waitFor()
  await p.locator('.thumbs button').first().click()
  await atPage(1)
  await scrollPreview(1150)
  await atPage(2)
  await scrollPreview(1150)
  await atPage(3)
  await scrollPreview(-1150)
  await atPage(2)
  await scrollPreview(-1150)
  await atPage(1)
  console.log('verified continuous scrolling, active page, draft and undo across pages')
  await checkPreviewScroll()
  await title('放大')
  await hit('旅行记录第 1 行').waitFor()
  await checkPreviewScroll(true)
  await title('适合宽度')
  await hit('旅行记录第 1 行').waitFor()
  console.log('verified scrolling to the page edges at 100% and 120%')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1010, 690))
  await p.waitForFunction(() => innerWidth <= 1010)
  await checkPreviewScroll()
  const thumbs = p.locator('.thumbs')
  const sidebar = await thumbs.boundingBox()
  await p.mouse.move(sidebar.x + sidebar.width / 2, sidebar.y + sidebar.height / 2)
  await p.mouse.wheel(0, 1000)
  await p.waitForFunction(() => document.querySelector('.thumbs').scrollTop > 0)
  assert.equal(await p.locator('.canvasArea').evaluate((el) => el.scrollTop), 0)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1310, 880))
  await p.waitForFunction(() => innerWidth > 1110)
  console.log('verified independent thumbnail and preview scrolling in a small window')
  await output('另存 PDF', 'multiple.pdf')
  await click('格式转换')
  await p.locator('.properties select').first().selectOption('json')
  const multi = JSON.parse((await output('开始转换', 'multiple.json')).toString())
  const numbers = multi.pages.flatMap((page) =>
    [...page.text.matchAll(/旅行记录第\s*(\d+)\s*行/g)].map((m) => Number(m[1])),
  )
  assert.deepEqual(
    numbers,
    Array.from({ length: 80 }, (_, i) => i + 1),
  )
  assert.match(multi.pages[2].text, /预算/)
  assert(multi.pages[2].text.indexOf('80 行') < multi.pages[2].text.indexOf('第二天'))
  assert.match(multi.pages[3].text, /行前准备/)
  await click('编辑 PDF')
  await title('撤销')
  await hit('09:00').waitFor()
  console.log('verified 80 unique lines across three pages')
  await click('旋转 90°')
  await wait()
  const beforeRotationEdit = await hit('02 第二天').boundingBox()
  await hit(rows[1].trim()).click()
  await inline.fill('旋转后缩短至一行')
  await inline.press('Enter')
  await hit('旋转后缩短').waitFor()
  const afterRotationEdit = await hit('02 第二天').boundingBox()
  assert(
    afterRotationEdit.x > beforeRotationEdit.x + 45,
    JSON.stringify({ beforeRotationEdit, afterRotationEdit }),
  )
  await title('撤销')
  await hit('09:00').waitFor()
  await title('撤销')
  await wait()
  await checkLayout(delta)
  await click('插入空白页')
  await wait()
  await click('添加文字')
  await current.locator('.sheet').click({ position: { x: 110, y: 65 } })
  await inline.fill('第一行')
  await inline.press('End')
  await inline.press('Shift+Enter')
  await p.keyboard.insertText('下一行 ' + 'PDF'.repeat(32))
  assert.match(await inline.inputValue(), /^第一行\n下一行/)
  await inline.press('Enter')
  await wait()
  await hit('第一行').waitFor()
  await hit('下一行').waitFor()
  await title('返回工作台')
  await click('放弃编辑并返回')
  // Vector shapes, images and the next line must travel together. The isolated footer is fixed.
  const fixture = await PDFDocument.create()
  const page = fixture.addPage([500, 600])
  page.drawText('Original', { x: 40, y: 540, size: 16 })
  page.drawText('After', { x: 40, y: 420, size: 16 })
  page.drawImage(await fixture.embedPng(readFileSync('public/icon.png')), {
    x: 220,
    y: 390,
    width: 60,
    height: 60,
  })
  page.drawRectangle({ x: 310, y: 390, width: 60, height: 60, color: rgb(1, 0, 0) })
  page.drawText('Footer', { x: 40, y: 32, size: 10 })
  await p.locator('input[type=file]').setInputFiles({
    name: 'graphics.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await fixture.save()),
  })
  await wait()
  const footer = await pageY('Footer')
  const after = await pageY('After')
  const findInk = () =>
    canvas.evaluate((el) => {
      const ctx = el.getContext('2d')
      return [0.5, 0.68].map((x) => {
        const data = ctx.getImageData(Math.round(el.width * x), 0, 1, el.height).data
        const index = data.findIndex((v, i) => i % 4 === 1 && v < 200)
        return (Math.floor(index / 4) * el.clientHeight) / el.height
      })
    })
  const starts = await findInk()
  const independent = await dragText('Original', 'After')
  assert(independent.text.includes('\n'))
  await p.keyboard.insertText('TEST')
  await inline.press('Enter')
  await hit(independent.before + 'TEST' + independent.after).waitFor()
  await title('撤销')
  await hit('After').waitFor()
  const deletion = await dragText('Original', 'After', true)
  await title('删除文字')
  await hit(deletion.before + deletion.after).waitFor()
  await title('撤销')
  await hit('After').waitFor()
  console.log('verified multi-line selection, replacement, deletion, backward drag and undo')
  await hit('Original').click()
  await inline.fill('Line one\nLine two\nLine three')
  await inline.press('Enter')
  await hit('Line one').waitFor()
  const movedBy = (await pageY('After')) - after
  const ends = await findInk()
  assert(movedBy > 45)
  assert(Math.abs((await pageY('Footer')) - footer) < 1)
  assert(ends.every((y, i) => Math.abs(y - starts[i] - movedBy) < 2))
  await hit('Line one').click()
  await inline.fill(numbered(21))
  await inline.press('Enter')
  await hit('旅行记录第 1 行').waitFor()
  await title('下一页')
  await hit('After').waitFor()
  const onNext = await findInk()
  assert(onNext.every((y) => y > 0))
  assert(Math.abs(onNext[0] - onNext[1]) < 10)
  await shot('moved-graphics')
  console.log('verified rotated page, overflow, vector and image positions, footer')
  await title('返回工作台')
  await click('放弃编辑并返回')
  // A manuscript with widely spaced body lines, an indented first line and a
  // different content-stream order. The PDF baseline interval is 32 pt, not 1.42 em.
  const spaced = await PDFDocument.create()
  const manuscript = spaced.addPage([500, 650])
  for (const i of [0, 3, 1, 2, 4]) {
    manuscript.drawText(['First line', 'Original row', 'Next row', 'Another line', 'Final row'][i], {
      x: i === 0 ? 64 : 36,
      y: 590 - i * 32,
      size: 14,
    })
  }
  await p.locator('input[type=file]').setInputFiles({
    name: 'spaced.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await spaced.save()),
  })
  await hit('Original row').waitFor()
  const sourceGap = (await pageY('Original row')) - (await pageY('First line'))
  const checkSpacing = async (multiplier = 1) => {
    const gap = await inline.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
    assert(Math.abs(gap - sourceGap * multiplier) < 0.15, JSON.stringify({ sourceGap, gap, multiplier }))
  }
  await dragText('Original row', 'Another line')
  await checkSpacing()
  await inline.press('Escape')
  await hit('Original row').click()
  await checkSpacing()
  await inline.fill('Revised row\nAdded line\nLast addition')
  await p.locator('.flowPreview canvas').waitFor()
  await checkSpacing()
  await inline.press('Enter')
  const checkRows = async () => {
    await hit('Revised row').waitFor()
    const names = [
      'First line',
      'Revised row',
      'Added line',
      'Last addition',
      'Next row',
      'Another line',
      'Final row',
    ]
    for (let i = 1; i < names.length; i++) {
      const gap = (await pageY(names[i])) - (await pageY(names[i - 1]))
      assert(Math.abs(gap - sourceGap) < 0.25, JSON.stringify({ name: names[i], gap, sourceGap }))
    }
  }
  await checkRows()
  await output('另存 PDF', 'spaced.pdf')
  await title('返回工作台')
  await p.locator('input[type=file]').setInputFiles(path.join(dir, 'spaced.pdf'))
  await checkRows()
  await hit('Added line').click()
  await checkSpacing()
  assert.match(await inline.inputValue(), /Revised row\nAdded line\nLast addition/)
  await p.getByLabel('行距', { exact: true }).fill('1.5')
  await checkSpacing((14 * 1.5) / 32)
  await title('应用 (Enter)')
  await hit('Added line').waitFor()
  assert(
    Math.abs((await pageY('Added line')) - (await pageY('Revised row')) - (sourceGap * 21) / 32) < 0.25,
  )
  await hit('Added line').click()
  await checkSpacing(21 / 32)
  assert.match(await inline.inputValue(), /Revised row\nAdded line\nLast addition/)
  await inline.press('Escape')
  await title('撤销')
  await wait()
  await checkRows()
  await title('返回工作台')
  console.log('verified original line spacing, selection, reflow, export, manual override and undo')
  const songFile = path.join(process.env.SystemRoot || '', 'Fonts', 'simsun.ttc')
  if (existsSync(songFile)) {
    const mixed = await PDFDocument.create()
    const data = readFileSync(songFile)
    mixed.registerFontkit({ create: () => fontkit.create(data, 'SimSun') })
    const song = await mixed.embedFont(data, { subset: true })
    const times = await mixed.embedFont(StandardFonts.TimesRoman)
    const sheet = mixed.addPage([540, 700])
    const style = { y: 570, size: 14, color: rgb(0.2, 0.4, 0.6), opacity: 0.8 }
    sheet.drawText('123456', { ...style, x: 56, font: times })
    sheet.drawText('测试字体', { ...style, x: 102, font: song })
    sheet.drawText(' 321', { ...style, x: 158, font: times })
    sheet.drawText('这一行保留首行缩进，作为行距参考。', { x: 80, y: 506, size: 14, font: song })
    sheet.drawText('需要修改的正文。', { x: 52, y: 474, size: 14, font: song })
    sheet.drawText('下面的段落应保持原有间隔。', { x: 80, y: 442, size: 14, font: song })
    await p.locator('input[type=file]').setInputFiles({
      name: 'fonts.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await mixed.save()),
    })
    await hit('需要修改的正文').waitFor()
    const chineseGap = (await pageY('需要修改的正文')) - (await pageY('这一行保留'))
    await hit('需要修改的正文').click()
    await inline.fill(
      '原来的句子修改之后增加了几行，新增的内容也应该延续上下文的行距。自动折行后，文字应当排列整齐，前后的段落依然保留相同的距离。',
    )
    const wrapped = await inline.evaluate((el) => String(new FormData(el.form).get('text')).split('\n'))
    assert(wrapped.length >= 3)
    assert(
      Math.abs(
        (await inline.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))) - chineseGap,
      ) < 0.25,
    )
    await inline.press('Enter')
    await hit('原来的句子').waitFor()
    const chineseRows = ['这一行保留', ...wrapped, '下面的段落']
    for (let i = 1; i < chineseRows.length; i++) {
      assert(
        Math.abs((await pageY(chineseRows[i])) - (await pageY(chineseRows[i - 1])) - chineseGap) < 0.25,
      )
    }
    await shot('spacing')
    await title('撤销')
    await hit('需要修改的正文').waitFor()
    console.log('verified Chinese soft wrapping with indented neighboring lines')
    await hit('123456').click()
    const inputStyle = () =>
      inline.evaluate((el) => {
        const style = getComputedStyle(el)
        return [style.fontFamily, style.color, style.fontSize, style.fontWeight]
      })
    const before = await inputStyle()
    assert.match(before[0], /Times New Roman.*SimSun/)
    assert.equal(before[1], 'rgba(51, 102, 153, 0.8)')
    const editedText = (await inline.inputValue()).replace('123456', '223456').replace('测试', '修改')
    assert.match(editedText, /修改字体/)
    await inline.fill(editedText)
    await inline.press('Enter')
    await hit('223456').waitFor()
    const saved = await PDFDocument.load(await output('另存 PDF', 'fonts.pdf'))
    const resources = saved.getPage(0).node.Resources().lookup(PDFName.of('Font'))
    const names = resources
      .entries()
      .map(([, ref]) => saved.context.lookup(ref).get(PDFName.of('BaseFont')).toString())
    assert(names.some((name) => name.includes('TimesNewRomanPSMT')))
    assert(!names.some((name) => name.includes('NotoSansSC')))
    await title('返回工作台')
    await p.locator('input[type=file]').setInputFiles(path.join(dir, 'fonts.pdf'))
    await hit('223456').click()
    assert.deepEqual(await inputStyle(), before)
    assert.equal(await inline.inputValue(), editedText)
    await inline.press('Escape')
    await title('返回工作台')
    console.log('verified Chinese and Latin fonts, color, opacity and spacing after reopening')
  }
  await p.locator('.entry').filter({ hasText: '使用指南' }).click()
  await wait()
  await hit('欢迎使用').hover()
  await shot('edit')
  await click('PDF 解析')
  await p
    .locator('.extracted')
    .getByText(/欢迎使用/)
    .waitFor()
  const txt = await output('导出全文 TXT', 'sample.txt')
  assert.match(txt.toString(), /编辑与整理/)
  console.log('parsed')
  await click('编辑 PDF')
  await hit('欢迎使用').click()
  await inline.fill('纸屿 PDF 编辑测试')
  await shot('inline')
  await inline.press('Enter')
  await wait()
  await hit('纸屿 PDF 编辑测试').waitFor()
  await shot('replaced')
  const visibleGlyphs = await hit('纸屿 PDF 编辑测试').evaluate((el) => {
    const canvas = el.closest('.sheet').querySelector('.paper canvas')
    const r = canvas.getBoundingClientRect(),
      box = el.getBoundingClientRect()
    const ctx = canvas.getContext('2d')
    const scale = canvas.width / r.width
    // Sample ink across the first and last Chinese characters and the Latin letters.
    return [0.07, 0.19, 0.33, 0.5, 0.64, 0.79, 0.94].map((f) => {
      const rgba = ctx.getImageData(
        (box.left - r.left + box.width * f) * scale - 14,
        (box.top - r.top) * scale,
        28,
        box.height * scale,
      ).data
      return rgba.some((v, i) => i % 4 === 0 && v < 120)
    })
  })
  assert(visibleGlyphs.every(Boolean), 'missing visible characters: ' + visibleGlyphs)
  await output('另存 PDF', 'text-edit.pdf')
  await title('返回工作台')
  await p.locator('input[type=file]').setInputFiles(path.join(dir, 'text-edit.pdf'))
  await wait()
  await click('PDF 解析')
  await p
    .locator('.extracted')
    .getByText(/纸屿 PDF 编辑测试/)
    .waitFor()
  assert.doesNotMatch(await p.locator('.extracted').innerText(), /欢迎使用/)
  await click('编辑 PDF')
  await hit('纸屿 PDF 编辑测试').click()
  await inline.fill('修改第二次')
  await title('应用 (Enter)')
  await hit('修改第二次').waitFor()
  await title('撤销')
  await hit('纸屿 PDF 编辑测试').click()
  await title('删除文字')
  await wait()
  await hit('文件留在').waitFor()
  assert.equal(await hit('纸屿 PDF 编辑测试').count(), 0)
  await title('撤销')
  await hit('纸屿 PDF 编辑测试').waitFor()
  const subtitle = hit('文件留在')
  const initial = await subtitle.boundingBox()
  await subtitle.click()
  await inline.fill('取消本次修改')
  await inline.press('Escape')
  await subtitle.click()
  await inline.fill('新的正文内容 123')
  await p.getByLabel('字号', { exact: true }).fill('14')
  await p.getByLabel('文字颜色').fill('#3166ed')
  const grip = await p.getByTitle('拖动文字').boundingBox()
  await p.mouse.move(grip.x + 12, grip.y + 12)
  await p.mouse.down()
  await p.mouse.move(grip.x + 52, grip.y + 12, { steps: 6 })
  await p.mouse.up()
  await title('应用 (Enter)')
  const moved = hit('新的正文内容 123')
  await moved.waitFor()
  assert(Math.abs((await moved.boundingBox()).x - initial.x - 40) < 2)
  await moved.click()
  assert.equal(await p.getByLabel('文字颜色').inputValue(), '#3166ed')
  assert.equal(await p.getByLabel('字号', { exact: true }).inputValue(), '14')
  await inline.press('Escape')
  await wait()
  console.log('verified text replacement, round trip, deletion and undo')
  await click('旋转 90°')
  await wait()
  await click('添加文字')
  await current.locator('.sheet').click({ position: { x: 105, y: 40 } })
  await inline.fill('测试批注')
  await inline.press('Enter')
  await wait()
  await hit('测试批注').waitFor()
  await click('高亮')
  const r = await canvas.boundingBox()
  await p.mouse.move(r.x + 120, r.y + 100)
  await p.mouse.down()
  await p.mouse.move(r.x + 254, r.y + 128, { steps: 5 })
  await p.mouse.up()
  await wait()
  await title('撤销')
  await wait()
  await title('重做')
  await wait()
  await shot('marked')
  const edited = await PDFDocument.load(await output('另存 PDF', 'edited.pdf'))
  assert.equal(edited.getPage(0).getRotation().angle, 90)
  await click('插入空白页')
  await wait()
  await click('复制此页')
  await wait()
  await click('删除此页')
  await wait()
  await title('上一页')
  await wait()
  const base = await canvas.boundingBox()
  for (const [i, tool] of ['矩形', '椭圆', '箭头', '直线', '画笔', '插入图片'].entries()) {
    if (tool === '插入图片') {
      const picker = p.waitForEvent('filechooser')
      await click(tool)
      await (await picker).setFiles('public/icon.png')
      await p.getByText(/icon.png/).waitFor()
    } else await click(tool)
    const x = base.x + 50 + (i % 3) * 220,
      y = base.y + 60 + Math.floor(i / 3) * 185
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 145, y + 82, { steps: 9 })
    await p.mouse.up()
    await wait()
  }
  await shot('shapes')
  const drawings = await PDFDocument.load(await output('另存 PDF', 'drawing.pdf'))
  assert.equal(drawings.getPageCount(), 3)
  await click('删除此页')
  await wait()
  await title('上一页')
  await wait()
  await click('后移一页')
  await wait()
  await click('删除此页')
  await wait()
  assert.equal((await PDFDocument.load(await output('另存 PDF', 'deleted.pdf'))).getPageCount(), 1)
  console.log('edited')
  await title('返回工作台')
  await p.locator('input[type=file]').setInputFiles('public/sample1.pdf')
  await wait()
  await click('文档对比')
  await click('选择对比文档')
  await pick('修订版')
  await p.getByText('发现 1 页差异').waitFor()
  await p.locator('.extracted ins').first().waitFor()
  await shot('compare')
  await scrollPreview(2400)
  await atPage(2)
  await current.locator('.paper canvas').nth(1).waitFor()
  await p.getByText('本页提取的文字一致').waitFor()
  await scrollPreview(-2400)
  await atPage(1)
  await p.locator('.extracted ins').first().waitFor()
  await output('导出对比报告', 'report.txt')
  console.log('compared')
  await click('格式转换')
  const fmt = p.locator('.properties select').first()
  await fmt.selectOption('json')
  const json = JSON.parse((await output('开始转换', 'converted.json')).toString())
  assert.equal(json.pages.length, 2)
  await fmt.selectOption('png')
  const images = unzipSync(await output('开始转换', 'images.zip'))
  assert.equal(Object.keys(images).length, 2)
  assert.equal(Object.values(images)[0][0], 137)
  await fmt.selectOption('jpg')
  await p.locator('.properties input').fill('1')
  assert.equal((await output('开始转换', 'single.jpg'))[0], 255)
  console.log('converted')
  await click('拆分 PDF')
  await p.locator('.properties input').fill('2')
  assert.equal((await PDFDocument.load(await output('导出页面', 'extract.pdf'))).getPageCount(), 1)
  await p.locator('.properties input').fill('')
  await fmt.selectOption('each')
  assert.equal(Object.keys(unzipSync(await output('导出页面', 'pages.zip'))).length, 2)
  await click('合并 PDF')
  await click('添加 PDF')
  await pick('使用指南')
  await p.locator('.queue').nth(1).getByTitle('上移').click()
  const merged = await PDFDocument.load(await output('合并并导出', 'merge.pdf'))
  assert.equal(merged.getPageCount(), 4)
  await title('返回工作台')
  await p.locator('.entry').filter({ hasText: 'sample1.pdf' }).click()
  await wait()
  await title('返回工作台')
  await p.locator('input[type=file]').setInputFiles(path.join(dir, 'merge.pdf'))
  await wait()
  await click('PDF 解析')
  await p
    .locator('.extracted')
    .getByText(/欢迎使用/)
    .waitFor()
  await title('下一页')
  await title('下一页')
  await p
    .locator('.extracted')
    .getByText(/山野旅行计划/)
    .waitFor()
  await click('编辑 PDF')
  await click('旋转 90°')
  await wait()
  await title('返回工作台')
  await click('继续编辑')
  await title('撤销')
  await wait()
  await title('返回工作台')
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid') })
  await p.getByText('无法读取 PDF，请检查文件是否完整。').waitFor()
  await p.locator('.sidebar').getByText('拆分 PDF').click()
  await pick('使用指南')
  await wait()
  await p.locator('.properties input').fill('2-9')
  await click('导出页面')
  await p.getByText(/请输入 1 到 2 之间/).waitFor()
  await title('返回工作台')
  const mixed = await PDFDocument.create()
  for (let i = 1; i <= 30; i++) {
    const sheet = mixed.addPage(i % 2 === 0 ? [800, 500] : [500, 800])
    sheet.drawText('Page number ' + i, { x: 60, y: sheet.getHeight() - 80 })
  }
  await p.locator('input[type=file]').setInputFiles({
    name: 'mixed.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await mixed.save()),
  })
  await wait()
  await click('PDF 解析')
  const number = p.getByLabel('页码', { exact: true })
  await number.fill('21')
  await number.press('Enter')
  await atPage(21)
  await p.locator('.extracted').getByText('Page number 21').waitFor()
  await title('放大')
  await atPage(21)
  await p.waitForFunction(() => {
    const page = document.querySelector('[data-page="21"] .sheet').getBoundingClientRect()
    const box = document.querySelector('.canvasArea').getBoundingClientRect()
    return Math.abs(page.top - box.top - 22) < 2
  })
  await scrollPreview(100000)
  await atPage(30)
  await p.locator('.extracted').getByText('Page number 30').waitFor()
  await p.waitForFunction(() => document.querySelectorAll('.pageList canvas').length < 7)
  await scrollPreview(-100000)
  await atPage(1)
  await p.locator('.extracted').getByText('Page number 1', { exact: true }).waitFor()
  await title('返回工作台')
  console.log('verified mixed page sizes, direct jumps, lazy rendering and synchronized text')
  await p.locator('.sidebar').getByText('合并 PDF').click()
  const dialog = p.waitForEvent('filechooser')
  await p.locator('.drop').click()
  await (await dialog).setFiles(['public/sample0.pdf', 'public/sample1.pdf'])
  await wait()
  assert.equal(await p.locator('.queue').count(), 2)
  console.log('verified invalid file, invalid range, unsaved edits and batch import')
  await title('返回工作台')
  await click('个人中心')
  await logout()
  // Use a fixture instead of modifying the distributor's manifest or visiting a real site.
  assert.equal(updates.newer('1.10.0', '1.9.9'), true)
  assert.equal(updates.newer('1.0.1', '2.0.0'), false)
  backend.state.release = {
    version: '2.0.0',
    notes: '测试版本说明',
    url: 'https://example.org/releases',
  }
  const loginAgain = async () => {
    await field('账号', 'paper-test')
    await field('密码', 'WindowTest456')
    await click('登录')
    await p.locator('.aboutButton').getByText('新版').waitFor()
  }
  await loginAgain()
  await p.getByText('发现新版本').waitFor()
  await p.getByText('测试版本说明').waitFor()
  await btn('前往下载').waitFor()
  await shot('update')
  await click('跳过此版本')
  await click('个人中心')
  await logout()
  await loginAgain()
  await p.locator('.aboutButton').click()
  await p.getByText('发现新版本').waitFor()
  if (!exe || (await p.evaluate(() => !!window.desktop.installRelease))) {
    await click('检查更新')
    await p.getByRole('dialog', { name: '下载新版本？' }).waitFor()
    await click('取消')
    const url = updates.downloadUrl('2.0.0')
    backend.state.release.url = url + '#sha256=' + 'a'.repeat(64)
    await click('检查更新')
    await p.getByRole('dialog', { name: '下载并安装新版本？' }).waitFor()
    await shot('update-confirm')
    await app.evaluate(({ shell, dialog }) => {
      shell.openExternal = async (link) => {
        globalThis.openedLink = link
      }
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    })
    await click('确认下载')
    await click('选择 7z 并安装')
    await btn('重新下载').waitFor()
    assert.equal(await app.evaluate(() => globalThis.openedLink), url)
    await click('取消')
  }
  await click('稍后提醒')
  console.log('verified update notification, version skip and manual review')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await p.getByRole('dialog', { name: '退出纸屿 PDF？' }).waitFor()
  const closed = app.waitForEvent('close', { timeout: 12000 })
  await click('确认退出')
  await closed
  console.log('verified exit and logout confirmation, cancellation and native close')
  assert.deepEqual(errors, [])
  console.log('all checks passed')
} catch (e) {
  console.log((await p.locator('body').innerText()).slice(0, 600))
  await shot('failure')
  throw e
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  await app.close().catch(() => {})
  backend.close()
}
