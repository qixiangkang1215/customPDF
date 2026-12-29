import { tr, locale } from './i18n'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Download,
  Save,
  Copy,
  Files,
  FilePlus,
  RotateCw,
  Trash2,
  ArrowUp,
  ArrowDown,
  Undo2,
  Redo2,
  FolderOpen,
  LoaderCircle,
  X,
  Maximize,
  FilePlus2,
} from 'lucide-react'
import { diffChars } from 'diff'
import { Controls, ExitDialog, Modal, tools, type Mode } from './ui'
import { Viewer } from './Viewer'
import { usePageScroll } from './usePageScroll'
import { EditTools } from './EditTools'
import type { Tool } from './EditorLayer'
import { saveDraft, type DraftInfo, type DraftRef, type DraftState, type PendingText } from './drafts'
import { edit, type Edit, type ImageFile } from './editing'
import './editing.css'
import {
  size,
  type Bytes,
  type Doc,
  errorText,
  stem,
  readPage,
  parse,
  compare,
  merge,
  convert,
  encode,
} from './pdf'
type Props = {
  doc: Doc
  owner: string
  fileId?: string
  resume?: DraftState
  onStaged: (info: DraftInfo) => void
  onRemoveDraft: (info: DraftRef) => Promise<void>
  mode: Mode
  extra: Doc[]
  notice: (msg: string) => void
  back: () => void
  onEdit: () => void
  add: (task: 'second' | 'append', fn: (docs: Doc[]) => void) => void
}
type Snapshot = { data: Bytes; n: number }
async function save(name: string, data: Bytes) {
  if (window.desktop) return window.desktop.save(name, data, locale)
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(new Blob([data]))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  return true
}
function Row({ children }: { children: ReactNode }) {
  return <div className="line">{children}</div>
}
function Pager({ n, max, jump }: { n: number; max: number; jump: (n: number) => void }) {
  return (
    <Row>
      <button className="icon" disabled={n <= 1} title={tr('上一页')} onClick={() => jump(n - 1)}>
        <ChevronLeft />
      </button>
      <input
        aria-label={tr('页码')}
        className="num"
        key={n}
        defaultValue={n}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const target = Number(e.target.value)
          if (target > 0 && target <= max && Number.isInteger(target)) jump(target)
          else e.target.value = String(n)
        }}
      />{' '}
      / {max}
      <button className="icon" disabled={n >= max} title={tr('下一页')} onClick={() => jump(n + 1)}>
        <ChevronRight />
      </button>
    </Row>
  )
}
function Differences({ a, b, n }: { a: Doc; b: Doc; n: number }) {
  const [result, set] = useState<ReactNode>(tr('正在对比…'))
  useEffect(() => {
    let active = true
    Promise.all([a, b].map((d) => (n > d.pdf.numPages ? '' : readPage(d, n))))
      .then(([left, right]) => {
        if (!active) return
        if (n > a.pdf.numPages || n > b.pdf.numPages)
          return set(n > a.pdf.numPages ? tr('对比文档新增此页') : tr('对比文档缺少此页'))
        if (left === right)
          return set(left ? tr('本页提取的文字一致') : tr('两页均未提取到文字，请查看页面图像'))
        const parts = diffChars(left, right, { timeout: 500 })
        set(
          !parts
            ? tr('文字差异过多，请查看页面图像')
            : parts.map((p, i) =>
                p.added ? (
                  <ins key={i}>{p.value}</ins>
                ) : p.removed ? (
                  <del key={i}>{p.value}</del>
                ) : (
                  <span key={i}>{p.value}</span>
                ),
              ),
        )
      })
      .catch(() => {
        if (active) set(tr('无法读取此页文字'))
      })
    return () => {
      active = false
    }
  }, [a, b, n])
  return <div className="extracted">{result}</div>
}
export default function Workspace({
  doc: original,
  owner,
  fileId,
  resume,
  onStaged,
  onRemoveDraft,
  mode: initial,
  extra,
  notice,
  back,
  add,
  onEdit,
}: Props) {
  const [doc, setDoc] = useState(original),
    [mode, switchMode] = useState(initial)
  const [zoom, setZoom] = useState(resume?.zoom ?? 1)
  const [tool, select] = useState<Tool>(
    resume?.pending && !resume.pending.original.ids.length ? 'text' : 'edit',
  )
  const [draft, setDraft] = useState<PendingText | undefined>(resume?.pending)
  const textForm = useRef<HTMLFormElement>(null)
  const [count, report] = useState(-1)
  const [image, insert] = useState<ImageFile>()
  const [pen, changePen] = useState({ color: '#ed4848', weight: 2 })
  const [marker, changeMark] = useState({ color: '#ffdc28', weight: 2 })
  const brush = tool === 'mark' ? marker : pen
  const [value, extracted] = useState(''),
    [meta, metadata] = useState('')
  const [range, pages] = useState(''),
    [format, output] = useState('png'),
    [scale, dpi] = useState(2),
    [single, split] = useState(false)
  const [other, second] = useState<Doc>(),
    [changes, changed] = useState<number[]>(),
    [step, progress] = useState('')
  const [queue, arrange] = useState<(Doc | null)[]>([null, ...extra])
  const [busy, status] = useState(''),
    [confirm, ask] = useState<'back' | 'close' | 'exit' | null>(null)
  const undo = useRef<Snapshot[]>([]),
    redo = useRef<Snapshot[]>([])
  const [activeDraft, setActiveDraft] = useState<DraftRef | undefined>(resume)
  const [saved, checkpoint] = useState({
    data: original.data,
    pending: resume?.pending,
    staged: !!resume,
  })
  const compareMode = mode === 'compare' && other
  const max = Math.max(doc.pdf.numPages, compareMode ? other.pdf.numPages : 0)
  const { panel, current: n, activate, jump, near } = usePageScroll(max, resume?.page)
  const list = queue.map((d) => d || doc)
  const isSplit = mode === 'split'
  const changedText =
    draft &&
    Object.keys(draft.block).some(
      (k) =>
        draft.block[k as keyof PendingText['block']] !== draft.original[k as keyof PendingText['block']],
    )
  const pending = changedText ? draft : undefined
  const dirty = saved.data !== doc.data || saved.pending !== pending
  const closeAllowed = useRef(false)
  useEffect(() => {
    function protect(e: BeforeUnloadEvent) {
      if (!closeAllowed.current && (window.desktop || dirty || busy)) {
        e.preventDefault()
        if (!busy) ask(dirty ? 'close' : 'exit')
      }
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [dirty, busy])
  function leave(destination: 'back' | 'close' = 'back') {
    closeAllowed.current = true
    if (destination === 'close' && window.desktop) {
      window.desktop.control('close')
      return
    }
    new Set([...list, doc, other]).forEach((d) => d?.close())
    back()
  }
  async function stage(destination?: 'back' | 'close') {
    if (busy) return
    ask(null)
    status(window.desktop ? tr('正在暂存并同步完整 PDF…') : tr('正在暂存…'))
    try {
      const field = textForm.current?.querySelector('textarea')
      const selection =
        field && pending
          ? {
              start: field.selectionStart,
              end: field.selectionEnd,
              direction:
                field.selectionDirection === 'backward' ? ('backward' as const) : ('forward' as const),
            }
          : undefined
      const { info, error, fork } = await saveDraft(
        owner,
        {
          id: activeDraft?.id ?? crypto.randomUUID(),
          base: activeDraft?.synced ? activeDraft.revision : activeDraft?.base,
          fileId,
          name: doc.name,
          data: doc.data,
          pending: pending && { ...pending, selection },
          page: pending?.page ?? Math.min(n, doc.pdf.numPages),
          zoom,
        },
        doc.pdf.numPages,
      )
      checkpoint({ data: doc.data, pending, staged: true })
      setActiveDraft(info)
      onStaged(info)
      if (error) {
        notice(tr('已暂存到本机，云端同步失败。') + error + tr('，请再次点击暂存重试。'))
        if (destination === 'close') return
      } else
        notice(
          fork
            ? tr('其他设备已更改原草稿，本次修改已单独暂存并同步')
            : info.synced
              ? tr('已暂存并同步，可在其他设备继续编辑')
              : tr('已暂存到本机草稿箱'),
        )
      if (destination) leave(destination)
    } catch {
      notice(tr('暂存失败，请检查磁盘空间或另存 PDF。当前编辑仍保留。'))
    } finally {
      status('')
    }
  }
  function change(m: Mode) {
    switchMode(m)
    select('edit')
    pages('')
    setZoom(1)
    jump(Math.min(n, doc.pdf.numPages))
  }
  useEffect(() => {
    document.querySelector('.thumbs .current')?.scrollIntoView({ block: 'nearest' })
  }, [n, mode])
  useEffect(() => {
    if (mode !== 'parse') return
    let active = true
    extracted('')
    metadata('')
    readPage(doc, n)
      .then((s) => {
        if (active) extracted(s)
      })
      .catch(() => {
        if (active) notice(tr('无法解析本页文字'))
      })
    doc.pdf
      .getMetadata()
      .then(({ info }) => {
        const i = info as Record<string, string>
        if (active)
          metadata(
            [i.Title, i.Author, i.PDFFormatVersion && 'PDF ' + i.PDFFormatVersion]
              .filter(Boolean)
              .join(' · '),
          )
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [doc, n, mode])
  useEffect(() => {
    changed(undefined)
    if (!other || mode !== 'compare') return
    const controller = new AbortController()
    progress(tr('正在对比…'))
    compare(doc, other, (i) => progress(tr('正在对比 ') + i + ' / ' + max), controller.signal)
      .then((ns) => {
        if (!controller.signal.aborted) {
          changed(ns)
          if (ns.length) jump(ns[0])
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) progress(tr('无法完成对比，请检查文件'))
      })
    return () => controller.abort()
  }, [doc, other, mode])
  async function run(fn: () => Promise<void>) {
    if (busy) return
    status(tr('处理中…'))
    try {
      await fn()
    } catch (e) {
      notice(errorText(e))
    } finally {
      status('')
    }
  }
  async function download(name: string, bytes: Bytes) {
    status(tr('正在保存…'))
    try {
      if (await save(name, bytes)) {
        notice(tr('已导出 ') + name)
        return true
      }
    } catch {
      throw Error(tr('保存失败，请检查文件名、扩展名及目录权限'))
    }
    return false
  }
  function commit(saveAfter = false) {
    if (!draft) return
    if (!changedText || (!draft.original.ids.length && !draft.block.text.trim())) {
      setDraft(undefined)
      if (saveAfter) void saveCurrent()
      return
    }
    if (draft.block.size < 3) return notice(tr('字号不能小于 3 pt'))
    // Hard wrapping serializes the visible line breaks without changing the caret or IME buffer.
    const wrapped = textForm.current && new FormData(textForm.current).get('text')
    const text = typeof wrapped === 'string' ? wrapped.replace(/\r\n?/g, '\n') : draft.block.text
    return update(
      { kind: 'text', original: draft.original, block: { ...draft.block, text } },
      saveAfter,
      draft.page,
    )
  }
  function saveDoc() {
    if (draft) return commit(true)
    return saveCurrent()
  }
  function saveCurrent() {
    return run(() => savePdf(doc))
  }
  async function savePdf(current: Doc) {
    if (!(await download(stem(current.name) + tr('-编辑.pdf'), current.data))) return
    checkpoint({ data: current.data, pending: undefined, staged: false })
    // Browser downloads cannot confirm that the user actually saved the file.
    if (!activeDraft || !window.desktop) return
    status(tr('PDF 已另存，正在移除草稿…'))
    try {
      await onRemoveDraft(activeDraft)
      setActiveDraft(undefined)
      notice(tr('PDF 已另存，已从草稿箱移除'))
    } catch (error) {
      notice(tr('PDF 已另存，但未能移除草稿。') + errorText(error))
    }
  }
  function update(action: Edit | 'undo' | 'redo', saveAfter = false, page = n) {
    return run(async () => {
      const reverse = action === 'undo' || action === 'redo'
      const from = action === 'undo' ? undo.current : redo.current
      const to = action === 'undo' ? redo.current : undo.current
      if (reverse && !from.length) return
      const target = reverse
        ? from[from.length - 1]
        : {
            data: await edit(doc, page, action),
            n:
              page +
              (action === 'prev'
                ? -1
                : action === 'next' || action === 'blank' || action === 'duplicate'
                  ? 1
                  : 0),
          }
      const next = await parse(doc.name, target.data)
      if (reverse) from.pop()
      else redo.current = []
      to.push({ data: doc.data, n: page })
      while (
        to.length > 1 &&
        (to.length > 20 || to.reduce((s, i) => s + i.data.length, 0) > 128 * 1024 * 1024)
      )
        to.shift()
      setDoc(next)
      if (!reverse) onEdit()
      if (
        typeof action === 'object' &&
        action.kind === 'text' &&
        next.pdf.numPages > doc.pdf.numPages &&
        !saveAfter
      ) {
        notice(tr('已自动插入 {0} 页，向下滚动即可查看。', next.pdf.numPages - doc.pdf.numPages))
      }
      doc.close()
      if (typeof action === 'string' || target.n !== n) jump(Math.min(target.n, next.pdf.numPages))
      setDraft(undefined)
      if (typeof action === 'object' && (action.kind === 'text' || action.kind === 'image'))
        select('edit')
      if (saveAfter) await savePdf(next)
    })
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('.veil') || busy) return
      if (e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (e.shiftKey) void stage()
        else void saveDoc()
        return
      }
      if (draft) {
        if (e.isComposing) return
        if (e.key === 'Escape') setDraft(undefined)
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && !e.defaultPrevented)
          commit()
        return
      }
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return
      if (e.key === 'ArrowRight' && n < max) jump(n + 1)
      if (e.key === 'ArrowLeft' && n > 1) jump(n - 1)
      if (mode === 'edit' && e.ctrlKey && e.key === 'z') void update('undo')
      if (mode === 'edit' && e.ctrlKey && e.key === 'y') void update('redo')
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function swap(i: number, j: number) {
    const q = [...queue]
    ;[q[i], q[j]] = [q[j], q[i]]
    arrange(q)
  }
  const icon = (label: string, element: ReactNode, onClick: () => void, disabled = false) => (
    <button className="icon" title={label} disabled={disabled} onClick={onClick}>
      {element}
    </button>
  )
  const operations = (
    <>
      <h3>{tr('页面操作')}</h3>
      <div className="pageActions">
        <button onClick={() => update('rotate')}>
          <RotateCw />
          {tr('旋转 90°')}
        </button>
        <button disabled={max === 1} onClick={() => update('remove')}>
          <Trash2 />
          {tr('删除此页')}
        </button>
        <button disabled={n <= 1} onClick={() => update('prev')}>
          <ArrowUp />
          {tr('前移一页')}
        </button>
        <button disabled={n >= max} onClick={() => update('next')}>
          <ArrowDown />
          {tr('后移一页')}
        </button>
        <button onClick={() => update('duplicate')}>
          <Files />
          {tr('复制此页')}
        </button>
        <button onClick={() => update('blank')}>
          <FilePlus />
          {tr('插入空白页')}
        </button>
      </div>
    </>
  )
  const exportFiles = () =>
    run(async () => {
      const type = isSplit ? (single ? 'split' : 'pdf') : format
      const result = await convert(doc, type, range, scale, status)
      await download(result.name, result.bytes)
    })
  return (
    <main
      className="workspace"
      onClickCapture={(e) => {
        if (!draft || (e.target as HTMLElement).closest('.textBar,.pageInput,.workTitle,.veil,dialog'))
          return
        e.stopPropagation()
        e.preventDefault()
        commit()
      }}
    >
      <header className="workTitle">
        {icon(tr('返回工作台'), <ArrowLeft />, () => (dirty ? ask('back') : leave()))}
        <img src="./logo.svg" />
        <b title={doc.name}>
          {dirty ? '• ' : ''}
          {doc.name}
        </b>
        {saved.staged && !dirty && (
          <span className={activeDraft?.synced ? 'draftStatus' : 'draftStatus localOnly'}>
            {activeDraft?.synced ? tr('已暂存') : tr('仅本机暂存')}
          </span>
        )}
        <button
          className="secondary"
          title={tr('暂存并同步完整 PDF 和编辑内容 (Ctrl+Shift+S)')}
          onClick={() => void stage()}
        >
          <Save />
          {tr('暂存')}
        </button>
        <button
          className="primary"
          title={
            activeDraft && window.desktop
              ? tr('另存成功后将移除当前草稿 (Ctrl+S)')
              : tr('另存 PDF (Ctrl+S)')
          }
          onClick={saveDoc}
        >
          <Download />
          {tr('另存 PDF')}
        </button>
        <Controls managedClose />
      </header>
      <div className="tabs">
        {tools.map((t) => (
          <button key={t.id} className={mode === t.id ? 'active' : ''} onClick={() => change(t.id)}>
            <t.icon />
            {tr(t.label)}
          </button>
        ))}
      </div>
      <div className={'desk ' + (compareMode ? 'dual' : '')}>
        {!compareMode && (
          <aside className="thumbs">
            {Array.from({ length: doc.pdf.numPages }, (_, i) => (
              <button className={n === i + 1 ? 'current' : ''} key={i} onClick={() => jump(i + 1)}>
                <Viewer doc={doc} n={i + 1} thumb />
                {i + 1}
              </button>
            ))}
          </aside>
        )}
        <div className="stage">
          <div className="bar">
            <Pager n={n} max={max} jump={jump} />
            <Row>
              {icon(tr('缩小'), <Minus />, () => setZoom((z) => Math.max(0.4, z - 0.2)), zoom <= 0.41)}
              <span>{Math.round(zoom * 100)}%</span>
              {icon(tr('放大'), <Plus />, () => setZoom((z) => Math.min(3, z + 0.2)), zoom >= 2.99)}
              {icon(tr('适合宽度'), <Maximize />, () => setZoom(1))}
            </Row>
            {mode === 'edit' && (
              <Row>
                {icon(tr('撤销'), <Undo2 />, () => update('undo'), !undo.current.length)}
                {icon(tr('重做'), <Redo2 />, () => update('redo'), !redo.current.length)}
              </Row>
            )}
          </div>
          <div className="canvasArea" ref={panel} tabIndex={0} aria-label={tr('PDF 连续预览')}>
            <div className="pageList">
              {Array.from({ length: max }, (_, i) => {
                const page = i + 1
                const active = page === n
                const editing = draft?.page === page
                const visible = active || editing || near.has(page)
                return (
                  <div
                    key={page}
                    data-page={page}
                    aria-current={active ? 'page' : undefined}
                    onPointerDownCapture={() => !draft && activate(page)}
                  >
                    {compareMode ? (
                      <div className="pair" style={{ width: zoom * 100 + '%' }}>
                        {[doc, other].map((d, j) => (
                          <div key={j}>
                            <h4>
                              {j ? tr('对比') : tr('原稿')} · {d.name}
                            </h4>
                            <Viewer doc={d} n={page} visible={visible} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Viewer
                        doc={doc}
                        n={page}
                        zoom={zoom}
                        visible={visible}
                        editor={
                          mode === 'edit' && visible && (!draft || editing)
                            ? {
                                tool,
                                brush,
                                image,
                                draft,
                                textForm,
                                setDraft: (value) => setDraft(value && { ...value, page }),
                                apply: (action) => update(action, false, page),
                                commit: () => commit(),
                                report: active ? report : undefined,
                              }
                            : undefined
                        }
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
        <aside className="properties">
          {mode !== 'edit' && <h2>{tr(tools.find((t) => t.id === mode)!.label)}</h2>}
          {mode === 'edit' && (
            <>
              <EditTools
                tool={tool}
                choose={select}
                count={count}
                active={!!draft}
                brush={brush}
                change={tool === 'mark' ? changeMark : changePen}
                image={image}
                insert={insert}
                notice={notice}
              />
              {operations}
              <p>{tr('编辑仅作用于当前副本。按 Ctrl + S 另存 PDF。')}</p>
            </>
          )}
          {mode === 'parse' && (
            <>
              <p>
                {tr('{0} 页', doc.pdf.numPages)} · {size(doc.data.length)}
                <br />
                {meta}
              </p>
              <Row>
                <b>{tr('第 {0} 页 · {1} 字符', n, value.length)}</b>
                {icon(
                  tr('复制本页文字'),
                  <Copy />,
                  async () => {
                    try {
                      await navigator.clipboard.writeText(value)
                      notice(tr('已复制本页文字'))
                    } catch {
                      notice(tr('复制失败，请手动选择文字复制'))
                    }
                  },
                  !value,
                )}
              </Row>
              <div className="extracted">{value || tr('未提取到文字。图片或扫描件需要 OCR 识别。')}</div>
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    const r = await convert(doc, 'txt', '', 1, status)
                    await download(r.name, r.bytes)
                  })
                }
              >
                <Download />
                {tr('导出全文 TXT')}
              </button>
            </>
          )}
          {mode === 'compare' && (
            <>
              <p>{tr('以当前文件为原稿，按页码检查文字与缩略图差异。')}</p>
              <button
                className="secondary"
                onClick={() =>
                  add('second', ([d]) => {
                    other?.close()
                    second(d)
                    jump(1)
                  })
                }
              >
                <FolderOpen />
                {other ? tr('更换对比文档') : tr('选择对比文档')}
              </button>
              {other && (
                <>
                  <h3>{changes ? tr('发现 {0} 页差异', changes.length) : step}</h3>
                  <div className="changes">
                    {changes?.map((i) => (
                      <button className={i === n ? 'active' : ''} key={i} onClick={() => jump(i)}>
                        {tr('第 {0} 页', i)}
                      </button>
                    ))}
                  </div>
                  <h3>
                    {tr('本页文字')}　<del>{tr('删除')}</del>　<ins>{tr('新增')}</ins>
                  </h3>
                  <Differences a={doc} b={other} n={n} />
                  {changes && (
                    <button
                      className="secondary"
                      onClick={() =>
                        run(async () => {
                          const lines = [
                            tr('原稿：') + doc.name,
                            tr('对比：') + other.name,
                            tr('差异页数：') + changes.length,
                          ]
                          for (const i of changes) {
                            lines.push(tr('第 {0} 页', i))
                            for (const d of [doc, other])
                              lines.push(
                                d.name,
                                i > d.pdf.numPages
                                  ? tr('无此页')
                                  : (await readPage(d, i)) || tr('无可提取文字'),
                              )
                          }
                          await download(tr('对比报告.txt'), encode(lines.join('\n\n')))
                        })
                      }
                    >
                      {tr('导出对比报告')}
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {(mode === 'convert' || isSplit) && (
            <>
              <h3>{isSplit ? tr('拆分方式') : tr('输出格式')}</h3>
              {isSplit ? (
                <select
                  value={single ? 'each' : 'one'}
                  onChange={(e) => split(e.target.value === 'each')}
                >
                  <option value="one">{tr('提取为一份 PDF')}</option>
                  <option value="each">{tr('每页一个 PDF')}</option>
                </select>
              ) : (
                <select value={format} onChange={(e) => output(e.target.value)}>
                  <option value="png">{tr('PNG 图片')}</option>
                  <option value="jpg">{tr('JPG 图片')}</option>
                  <option value="txt">{tr('TXT 纯文本')}</option>
                  <option value="json">{tr('JSON 逐页文本')}</option>
                </select>
              )}
              {!isSplit && ['png', 'jpg'].includes(format) && (
                <>
                  <h3>{tr('图片分辨率')}</h3>
                  <select value={scale} onChange={(e) => dpi(+e.target.value)}>
                    {[1, 2, 3, 4].map((d) => (
                      <option key={d} value={d}>
                        {72 * d} DPI
                      </option>
                    ))}
                  </select>
                </>
              )}
              <h3>{tr('页码范围')}</h3>
              <input
                placeholder={tr('留空表示全部页面')}
                value={range}
                onChange={(e) => pages(e.target.value)}
              />
              <p>
                {tr('支持单页及范围，例如 1, 3-5。多份结果将打包为 ZIP。')}
                {!isSplit && ['txt', 'json'].includes(format) && tr('不含 OCR 及图像批注。')}
              </p>
              <button className="primary" onClick={exportFiles}>
                <Download />
                {isSplit ? tr('导出页面') : tr('开始转换')}
              </button>
            </>
          )}
          {mode === 'merge' && (
            <>
              <p>
                {tr(
                  '按以下顺序合并，共 {0} 页',
                  list.reduce((s, d) => s + d.pdf.numPages, 0),
                )}
              </p>
              {list.map((d, i) => (
                <div className="queue" key={i}>
                  <b>
                    {i + 1}. {d.name}
                  </b>
                  <Row>
                    {tr('{0} 页', d.pdf.numPages)}
                    {icon(tr('上移'), <ArrowUp />, () => swap(i, i - 1), !i)}
                    {icon(tr('下移'), <ArrowDown />, () => swap(i, i + 1), i === list.length - 1)}
                    {d !== doc &&
                      icon(tr('移除'), <X />, () => {
                        d.close()
                        arrange(queue.filter((a) => a !== d))
                      })}
                  </Row>
                </div>
              ))}
              <button
                className="secondary"
                onClick={() => add('append', (ds) => arrange([...queue, ...ds]))}
              >
                <FilePlus2 />
                {tr('添加 PDF')}
              </button>
              <button
                className="primary"
                disabled={list.length < 2}
                onClick={() =>
                  run(async () => {
                    await download(stem(doc.name) + tr('-合并.pdf'), await merge(list))
                  })
                }
              >
                <Download />
                {tr('合并并导出')}
              </button>
            </>
          )}
        </aside>
      </div>
      {busy && (
        <div className="veil busy">
          <LoaderCircle className="spin" />
          {busy}
        </div>
      )}
      {confirm === 'exit' && <ExitDialog cancel={() => ask(null)} confirm={() => leave('close')} />}
      {(confirm === 'close' || confirm === 'back') && (
        <Modal title={tr('还有未保存的编辑')} close={() => ask(null)}>
          <p>{tr('暂存会同步完整 PDF 和未确认的文字，登录同一账号即可继续编辑。原文件保持不变。')}</p>
          <div className="draftChoices">
            <button className="link" onClick={() => leave(confirm)}>
              {confirm === 'close' ? tr('放弃编辑并退出') : tr('放弃编辑并返回')}
            </button>
            <button className="secondary" onClick={() => ask(null)}>
              {tr('继续编辑')}
            </button>
            <button className="primary" disabled={!!busy} onClick={() => void stage(confirm)}>
              {confirm === 'close' ? tr('暂存并退出') : tr('暂存并返回')}
            </button>
          </div>
        </Modal>
      )}
    </main>
  )
}
