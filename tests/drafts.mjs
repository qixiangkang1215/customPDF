import { _electron } from 'playwright-core'
import { mkdirSync, readFileSync, copyFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { fixture } from './mock-api.mjs'

export async function checkDrafts(url, username = 'draft-', password = 'TestDraft1234') {
  const root = path.resolve(import.meta.dirname, '..')
  const dir = path.join(root, 'tmp/drafts-' + Date.now())
  const sample = path.join(root, 'public/sample1.pdf')
  const snapshot = (name) => p.screenshot({ path: path.join(root, 'tmp/draft-' + name + '.png') })
  mkdirSync(dir, { recursive: true })
  const backend = url ? undefined : await fixture(dir)
  const exe = process.env.TEST_EXE
  let app, p
  const errors = []
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const field = (name, value) => p.getByLabel(name, { exact: true }).fill(value)
  const title = (name) => p.getByTitle(name, { exact: true }).click()
  const input = () => p.getByLabel('页面文字')
  async function saveTo(name, shortcut = false) {
    await app.evaluate(
      ({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ filePath, canceled: !filePath })
      },
      name && path.join(dir, name),
    )
    if (shortcut) await p.keyboard.press('Control+s')
    else await click('另存 PDF')
    await p.locator('.busy').waitFor({ state: 'hidden' })
  }
  async function launch(profile = dir) {
    app = await _electron.launch({
      args: [...(exe ? [] : [root]), '--user-data-dir=' + profile],
      executablePath: exe,
      env: { ...process.env, ZHIYU_API_URL: url ?? backend.url },
      timeout: 20000,
    })
    p = await app.firstWindow()
    p.setDefaultTimeout(url ? 20000 : 8000)
    p.on('pageerror', (err) => errors.push(err))
    await p.locator('.loginPage').waitFor()
  }
  async function signIn(account, register = false) {
    if (register) await click('创建账号')
    await field('账号', username + account)
    await field('密码', password)
    if (register) await field('确认密码', password)
    await click(register ? '注册并登录' : '登录')
    await p.locator('.hero').waitFor()
  }
  try {
    await launch()
    await signIn('one', true)
    const source = path.join(dir, '稿件.pdf')
    copyFileSync(sample, source)
    await p.locator('input[type=file]').setInputFiles(source)
    await p.getByRole('button', { name: /编辑原文 09:00/ }).click()
    await title('关闭')
    await p.getByRole('dialog', { name: '退出纸屿 PDF？' }).waitFor()
    await click('取消')
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
    await input().fill('第一页的暂存内容')
    await input().press('Enter')
    await p.getByRole('button', { name: /编辑原文 第一页的暂存内容/ }).waitFor()
    await click('暂存')
    await p.getByText('已暂存', { exact: true }).waitFor()
    await title('关闭')
    await p.getByRole('dialog', { name: '退出纸屿 PDF？' }).waitFor()
    await click('取消')
    await title('下一页')
    await title('放大')
    await p.locator('[data-page="2"] .hit').first().click()
    await input().fill('第二页尚未确认')
    await input().press('End')
    await input().press('ArrowLeft')
    await field('行距', '1.8')
    await title('关闭')
    await p.getByRole('button', { name: '暂存并退出' }).waitFor()
    assert.equal(await p.getByRole('dialog').count(), 1)
    await snapshot('close')
    const closed = app.waitForEvent('close', { timeout: 12000 })
    await click('暂存并退出')
    await closed
    assert.deepEqual(readFileSync(source), readFileSync(sample))
    renameSync(source, path.join(dir, 'moved.pdf'))
    await launch(dir + '-device2')
    await signIn('two', true)
    await click('草稿箱')
    await click('刷新草稿')
    await p.getByRole('button', { name: '刷新草稿' }).waitFor()
    await p.locator('.empty').waitFor()
    assert.equal(await p.locator('.entry').count(), 0)
    await click('个人中心')
    await click('退出登录')
    await click('确认退出')
    await signIn('one')
    await p.locator('.resumeDraft').waitFor()
    await snapshot('home')
    await p.locator('.resumeDraft').click()
    await input().waitFor()
    assert.equal(await input().inputValue(), '第二页尚未确认')
    assert.equal(await input().evaluate((el) => el.selectionStart), '第二页尚未确'.length)
    assert.equal(await p.getByLabel('行距', { exact: true }).inputValue(), '1.8')
    await p.getByText('120%', { exact: true }).waitFor()
    assert.equal(await p.locator('.num').inputValue(), '2')
    await input().fill('恢复后再次编辑')
    await input().press('Enter')
    await p.getByRole('button', { name: /编辑原文 恢复后再次编辑/ }).waitFor()
    await title('上一页')
    await p.getByRole('button', { name: /编辑原文 第一页的暂存内容/ }).waitFor()
    if (backend) {
      backend.state.draftsOffline = true
      await click('暂存')
      await p.getByText('仅本机暂存', { exact: true }).waitFor()
      await title('返回工作台')
      await click('草稿箱')
      await p.getByText('仅本机', { exact: true }).waitFor()
      await title('继续编辑草稿')
      await p.getByRole('button', { name: /编辑原文 第一页的暂存内容/ }).waitFor()
      backend.state.draftsOffline = false
    }
    await p.keyboard.press('Control+Shift+s')
    await p.getByText('已暂存', { exact: true }).waitFor()
    await title('返回工作台')
    await click('草稿箱')
    await p.locator('.entry').waitFor()
    assert.equal(await p.locator('.entry').count(), 1)
    await snapshot('list')
    await p.getByPlaceholder('搜索草稿…').fill('不存在的稿件')
    await p.locator('.empty').waitFor()
    await p.getByPlaceholder('搜索草稿…').fill('稿件')
    await title('继续编辑草稿')
    await title('下一页')
    await p.getByRole('button', { name: /编辑原文 恢复后再次编辑/ }).click()
    await input().fill('第三次修改')
    await title('返回工作台')
    await click('暂存并返回')
    await title('继续编辑草稿')
    await input().waitFor()
    assert.equal(await input().inputValue(), '第三次修改')
    if (backend) {
      // Create a second local entry in the pre-sync IndexedDB format.
      await p.evaluate(async () => {
        const { user } = await window.desktop.account('session')
        await new Promise((resolve, reject) => {
          const open = indexedDB.open('paper-drafts-' + user.id)
          open.onsuccess = () => {
            const db = open.result
            const tx = db.transaction(['summary', 'documents'], 'readwrite')
            const copies = tx.objectStore('documents')
            const read = copies.openCursor()
            read.onsuccess = () => {
              const { data, page, zoom } = read.result.value
              const id = crypto.randomUUID(),
                name = '旧稿件.pdf'
              copies.put({ id, name, data, page, zoom })
              tx.objectStore('summary').put({
                id,
                name,
                page,
                pages: 2,
                bytes: data.size,
                time: Date.now(),
              })
            }
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onabort = () => reject(tx.error)
          }
        })
      })
      const store = backend.state.currentDrafts
      const first = [...store.values()][0]
      first.revision = crypto.randomUUID()
      await input().fill('不同设备上的修改')
      await saveTo('并发.pdf', true)
      await p.getByText(/PDF 已另存，但未能移除草稿/).waitFor()
      assert.equal(store.get(first.id).revision, first.revision)
      await click('暂存')
      await p.getByText(/本次修改已单独暂存并同步/).waitFor()
      assert.equal(store.size, 2)
      assert.equal(store.get(first.id).state.pending.block.text, '第三次修改')
      const fork = [...store.values()].find((d) => d.id !== first.id)
      await saveTo('')
      assert.equal(store.size, 2)
      await saveTo('missing/failed.pdf')
      await p.getByText(/保存失败，请检查文件名/).waitFor()
      assert.equal(store.size, 2)
      await p.getByRole('button', { name: /编辑原文 不同设备上的修改/ }).click()
      await input().fill('另存时确认文字')
      await saveTo('已完成.pdf', true)
      await p.getByText(/已从草稿箱移除/).waitFor()
      assert.equal(readFileSync(path.join(dir, '已完成.pdf')).toString('ascii', 0, 5), '%PDF-')
      assert.equal(store.size, 1)
      assert(store.has(first.id))
      await click('暂存')
      await p.getByText('已暂存', { exact: true }).waitFor()
      assert.equal(store.size, 2)
      assert(!store.has(fork.id))
      await title('返回工作台')
      const old = p.locator('.entry').filter({ hasText: '旧稿件.pdf' })
      await old.getByText('仅本机').waitFor()
      assert.equal(store.size, 2)
      await old.click()
      await click('暂存')
      await p.getByText('已暂存', { exact: true }).waitFor()
      assert.equal(store.size, 3)
      await title('返回工作台')
      await old.click()
      backend.state.draftsOffline = true
      await saveTo('离线另存.pdf')
      await p.getByText(/PDF 已另存，但未能移除草稿/).waitFor()
      assert.equal(store.size, 3)
      backend.state.draftsOffline = false
      await saveTo('旧稿件完成.pdf')
      await p.getByText(/已从草稿箱移除/).waitFor()
      assert.equal(store.size, 2)
      backend.state.draftsOffline = true
      await title('返回工作台')
      await p.getByRole('button', { name: '刷新草稿' }).waitFor()
      assert.equal(await old.count(), 0)
      backend.state.draftsOffline = false
      await click('刷新草稿')
      await p.getByRole('button', { name: '刷新草稿' }).waitFor()
      await p.getByTitle('删除草稿').first().click()
      await click('确认删除')
      await p.locator('.busy').waitFor({ state: 'hidden' })
      assert.equal(store.size, 1)
      console.log('Save As cleanup, cancellation, write failure, conflict and re-staging passed')
      console.log('Offline reopen and retry, legacy opt-in and concurrent draft preservation passed')
    } else {
      await title('返回工作台')
    }
    await title('删除草稿')
    await click('取消')
    await title('删除草稿')
    await click('确认删除')
    await p.locator('.empty').waitFor()
    await p.getByRole('button', { name: '刷新草稿' }).waitFor()
    assert.equal(await p.locator('.entry').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      'Cross-device draft restore, moved source, account isolation, pending edits, zoom, page, overwrite and deletion passed',
    )
  } catch (e) {
    if (p && !p.isClosed()) {
      console.log((await p.locator('body').innerText()).slice(0, 450))
      await snapshot('error')
    }
    throw e
  } finally {
    await app?.evaluate(({ app }) => app.exit(0)).catch(() => {})
    await app?.close().catch(() => {})
    backend?.close()
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await checkDrafts()
