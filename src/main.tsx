import { tr, locale, useLanguage, translateMessage } from './i18n'
import { LanguageSelect } from './LanguageSelect'
import { useEffect, useRef, useState, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutGrid,
  FilePenLine,
  Archive,
  Clock3,
  Star,
  Settings2,
  CircleHelp,
  Search,
  ShieldCheck,
  FolderOpen,
  ArrowRight,
  Ellipsis,
  Trash2,
  FileUp,
  LoaderCircle,
  X,
  ArrowUpRight,
  ChevronRight,
  Info,
  ChevronLeft,
} from 'lucide-react'
import { Login, About, Avatar, Profile, useRelease, type User, type AccountResult } from './Account'
import {
  type Mode,
  type Item,
  type LibraryAction,
  tools,
  Controls,
  Modal,
  FileBadge,
  ToolIcon,
} from './ui'
import { type Doc, type Bytes, parse, size, errorText } from './pdf'
import {
  listDrafts,
  readDraft,
  removeDraft,
  type DraftInfo,
  type DraftRef,
  type DraftState,
} from './drafts'
import './style.css'
import './workspace.css'
const Workspace = lazy(() => import('./Workspace'))
type Picker = Mode | 'append' | 'second'
const nav = [
  ['工作台', LayoutGrid],
  ['最近打开', Clock3],
  ['我的收藏', Star],
  ['最近编辑', FilePenLine],
  ['草稿箱', Archive],
] as const
const draftTab = 4
const profileTab = nav.length
const samples: Item[] = ['纸屿 PDF 使用指南', '山野旅行计划', '山野旅行计划（修订版）'].map(
  (name, i) => ({
    name: name + '.pdf',
    id: 'sample' + i,
    bytes: [119614, 103897, 105693][i],
    pages: 2,
    time: 0,
  }),
)
const memory = new Map<string, Bytes>()
function initial(scope: string): Item[] {
  try {
    return JSON.parse(localStorage.getItem(scope + 'library') || 'null') ?? samples
  } catch {
    return samples
  }
}
const sample = (id: string) => /^sample[0-2]$/.test(id)
function when(time: number) {
  if (!time) return '—'
  const d = new Date(time),
    today = new Date()
  const date = d.toLocaleDateString(locale)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const day =
    date === today.toLocaleDateString(locale)
      ? tr('今天')
      : date === yesterday.toLocaleDateString(locale)
        ? tr('昨天')
        : date
  return day + ' ' + d.toTimeString().slice(0, 5)
}
function App({
  user,
  version,
  notes,
  setUser,
}: {
  user?: User
  version: string
  notes?: string
  setUser: (user: User | null, warning?: string) => void
}) {
  const scope = user && !user.legacy ? user.localId + '.' : ''
  const owner = user?.id ?? 'browser'
  const [drafts, setDrafts] = useState<DraftInfo[]>([])
  const [draftRefresh, refreshDrafts] = useState(0)
  const [draftOffline, setDraftOffline] = useState(false)
  const [listing, setListing] = useState(false)
  const [deleting, setDeleting] = useState<DraftInfo>()
  const [syncing, sync] = useState(false)
  const release = useRelease(user, savePreferences)
  const [items, setItems] = useState(() => initial(scope))
  const [tab, setTab] = useState(0),
    [query, search] = useState('')
  const [modal, show] = useState<'help' | 'settings' | 'about' | null>(null)
  const [picker, pick] = useState<Picker | null>(null)
  const [session, start] = useState<{
    doc: Doc
    mode: Mode
    extra: Doc[]
    fileId?: string
    resume?: DraftState
  } | null>(null)
  const [busy, loading] = useState(false),
    [drag, dragging] = useState(false)
  const [menu, more] = useState(''),
    [toast, tell] = useState('')
  const [keep, remember] = useState(user?.keep ?? localStorage.getItem(scope + 'keep') !== 'false')
  const [mode, setMode] = useState<'edit' | 'parse'>(
    user?.mode ?? (localStorage.getItem(scope + 'mode') === 'parse' ? 'parse' : 'edit'),
  )
  const input = useRef<HTMLInputElement>(null),
    field = useRef<HTMLInputElement>(null)
  const pending = useRef<Picker>('edit'),
    onAdd = useRef<((files: Doc[]) => void) | null>(null)
  const timer = useRef<number>(0)
  function notice(text: string) {
    tell(text)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => tell(''), 4200)
  }
  useEffect(() => {
    if (session) return
    let active = true
    setListing(true)
    listDrafts(owner)
      .then(({ rows, offline }) => {
        if (active) {
          setDrafts(rows)
          setDraftOffline(offline)
        }
      })
      .catch(() => {
        if (active) notice(tr('无法读取本机草稿箱，请检查存储空间'))
      })
      .finally(() => {
        if (active) setListing(false)
      })
    return () => {
      active = false
    }
  }, [owner, session, draftRefresh])
  async function resumeDraft(info: DraftInfo) {
    if (busy) return
    loading(true)
    try {
      const copy = await readDraft(owner, info)
      const { name, data, ...resume } = copy
      const doc = await parse(name, data)
      start({ doc, mode: 'edit', extra: [], fileId: resume.fileId, resume })
      search('')
    } catch (error) {
      notice(tr('无法打开这份草稿，') + errorText(error))
    } finally {
      loading(false)
    }
  }
  async function removeCopy(info: DraftRef) {
    await removeDraft(owner, info)
    setDrafts((old) => old.filter((d) => d.id !== info.id))
  }
  async function deleteCopy(info: DraftInfo) {
    if (busy) return
    loading(true)
    try {
      await removeCopy(info)
      notice(tr('已删除草稿'))
    } catch (error) {
      notice(tr('未能删除草稿，') + errorText(error))
    } finally {
      refreshDrafts((x) => x + 1)
      setDeleting(undefined)
      loading(false)
    }
  }
  const revision = useRef(0)
  const [matches, setMatches] = useState<Item[]>()
  function record(action: LibraryAction, data?: Record<string, unknown>) {
    revision.current++
    setMatches(undefined)
    if (!window.desktop) return
    void window.desktop
      .library(action, data)
      .then((result) => {
        if (result.error)
          notice(
            result.expired
              ? tr('登录已过期，请重新登录以同步记录')
              : tr('文件记录未同步，') + translateMessage(result.error),
          )
      })
      .catch(() => notice(tr('文件记录未同步，请检查网络')))
  }
  useEffect(() => {
    if (!window.desktop || !user) return
    const marker = scope + 'library-import-' + user.id
    if (localStorage.getItem(marker)) return
    const legacy = items.filter((i) => i.star || (keep && i.time))
    // Enqueue before the first list request. The server never overwrites newer metadata on import.
    void Promise.all(legacy.map((i) => window.desktop!.library('import', { ...i, star: !!i.star })))
      .then((results) => {
        if (results.some((r) => r.error)) notice(tr('部分旧文件记录未同步'))
        else localStorage.setItem(marker, '1')
      })
      .catch(() => notice(tr('旧文件记录未同步')))
  }, [])
  useEffect(() => {
    setMatches(undefined)
    if (!window.desktop || !user || tab === profileTab || tab === draftTab || session) return
    let active = true
    const version = revision.current
    const q = query.trim()
    const view = tab === 2 ? 'favorites' : tab === 3 ? 'edited' : tab === 1 ? 'recent' : 'all'
    const timer = window.setTimeout(
      async () => {
        try {
          const result = await window.desktop!.library('list', { q, view })
          if (!active || version !== revision.current) return
          if (!result.files) throw Error()
          const files = result.files
          const seen = new Set(files.map((i) => i.id))
          const defaults = items
            .filter(
              (i) => sample(i.id) && !seen.has(i.id) && i.name.toLowerCase().includes(q.toLowerCase()),
            )
            .map((i) => ({ ...i, time: 0, star: view === 'recent' && !!i.star, edited: 0, edits: 0 }))
          if (q || view !== 'all') setMatches([...files, ...defaults])
          else setItems([...files, ...defaults])
        } catch {
          if (active) notice(tr('无法获取最新文件记录，暂时显示本机缓存'))
        }
      },
      q ? 250 : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query, tab, session])
  async function savePreferences(patch: Partial<User>) {
    if (syncing) return false
    if (window.desktop) {
      sync(true)
      try {
        const result = await window.desktop.account('preferences', patch)
        if (result.expired) {
          setUser(null)
          return false
        }
        if (!result.user) {
          notice(translateMessage(result.error) || tr('设置保存失败'))
          return false
        }
        setUser(result.user)
      } catch {
        notice(tr('设置保存失败，请重试'))
        return false
      } finally {
        sync(false)
      }
    }
    if (patch.mode) setMode(patch.mode)
    if (patch.keep !== undefined) {
      remember(patch.keep)
      if (!patch.keep) clearHistory(false)
    }
    return true
  }
  useEffect(() => {
    localStorage.setItem(
      scope + 'library',
      JSON.stringify(items.filter((i) => sample(i.id) || (window.desktop && (keep || i.star)))),
    )
    localStorage.setItem(scope + 'keep', String(keep))
    localStorage.setItem(scope + 'mode', mode)
  }, [items, keep, mode, scope])
  useEffect(() => {
    if (release.prompt && (!modal || modal === 'about') && !session && !picker && !busy && !drag) {
      release.setPrompt(false)
      show('about')
    }
  }, [release.prompt, modal, session, picker, busy, drag])
  function choose(task: Picker) {
    pending.current = task
    input.current!.multiple = task === 'merge' || task === 'append'
    input.current!.click()
  }
  function forget(list: Item[]) {
    for (const item of list) record('remove', { id: item.id })
    const ids = list.map((i) => i.id)
    setItems((old) => old.filter((i) => !ids.includes(i.id)))
    ids.forEach((id) => memory.delete(id))
    void window.desktop?.forget(ids)
  }
  function clearHistory(send = true) {
    if (send) record('clear')
    const ids = items.filter((i) => !i.star && !sample(i.id)).map((i) => i.id)
    void window.desktop?.forget(ids)
    ids.forEach((id) => memory.delete(id))
    setItems((old) =>
      old.filter((i) => i.star || sample(i.id)).map((i) => ({ ...i, time: 0, edited: 0, edits: 0 })),
    )
  }
  function toggleFavorite(item: Item) {
    const star = !item.star
    if (!star && !item.time && !sample(item.id)) return forget([item])
    record('favorite', { ...item, star })
    setItems((old) =>
      old.some((i) => i.id === item.id)
        ? old.map((i) => (i.id === item.id ? { ...i, star } : i))
        : [...old, { ...item, star }],
    )
  }
  function edited() {
    const id = session?.fileId
    if (!id || !keep) return
    // A saved copy can outlive its entry in recent files. Respect cleared history.
    if (session?.resume && !items.some((item) => item.id === id && (item.star || item.time))) return
    record('edit', { id })
    const time = Date.now()
    setItems((old) =>
      old.map((i) => (i.id === id ? { ...i, edited: time, edits: (i.edits || 0) + 1 } : i)),
    )
  }
  async function open(sources: (Item | File)[], task: Picker) {
    if (busy || !sources.length) return
    if (sources.length > 1 && task !== 'merge' && task !== 'append') {
      if (session || picker) return notice(tr('请一次选择一份 PDF'))
      task = 'merge'
    }
    const docs: Doc[] = []
    const rows: Item[] = []
    loading(true)
    try {
      for (const s of sources) {
        if (!/\.pdf$/i.test(s.name)) throw Error(tr('仅支持 PDF 文件'))
        let id = '',
          data: Bytes | undefined | null
        if (s instanceof File) {
          data = new Uint8Array(await s.arrayBuffer())
        } else {
          id = s.id
          data = sample(id)
            ? new Uint8Array(await (await fetch('./' + id + '.pdf')).arrayBuffer())
            : window.desktop
              ? await window.desktop.reopen(id)
              : memory.get(id)
        }
        if (!data) throw Error(tr('本机找不到该文件，可能已移动或来自其他设备，请重新选择 PDF。'))
        const d = await parse(s.name, data)
        docs.push(d)
      }
      // Validate the complete batch before recording any newly opened paths.
      for (const [index, d] of docs.entries()) {
        const source = sources[index]
        let id = ''
        if (source instanceof File) {
          if (!keep) continue
          if (window.desktop) id = (await window.desktop.remember(source)) || ''
          else {
            id = crypto.randomUUID()
            memory.set(id, d.data)
          }
        } else id = source.id
        if (id && keep)
          rows.push({
            ...items.find((i) => i.id === id),
            id,
            name: d.name,
            bytes: d.data.byteLength,
            pages: d.pdf.numPages,
            time: Date.now(),
          })
      }
      for (const row of [...rows].reverse()) record('open', row)
      if (task === 'append' || task === 'second') onAdd.current?.(docs)
      else start({ doc: docs[0], mode: task, extra: docs.slice(1), fileId: rows[0]?.id })
      setItems((old) => [
        ...rows.filter((r, i) => rows.findIndex((a) => a.id === r.id) === i),
        ...old.filter((r) => !rows.some((a) => a.id === r.id)),
      ])
      pick(null)
      search('')
    } catch (e) {
      docs.forEach((d) => d.close())
      notice(errorText(e))
    } finally {
      loading(false)
    }
  }
  function go(i: number) {
    if (i === draftTab) refreshDrafts((x) => x + 1)
    setTab(i)
    search('')
    more('')
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (busy) return
      if (e.key === 'Escape') {
        setDeleting(undefined)
        show(null)
        pick(null)
        more('')
        search('')
      }
      if (modal || deleting || tab === profileTab) return
      if (!session && e.ctrlKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        choose(picker || mode)
      }
      if (!session && e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        field.current?.focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const visible = (matches ?? items).filter(
    (i) =>
      (tab !== 1 || i.time || sample(i.id)) &&
      (tab !== 2 || i.star) &&
      (tab !== 3 || i.edited) &&
      i.name.toLowerCase().includes(query.toLowerCase().trim()),
  )
  if (tab === 3) visible.sort((a, b) => (b.edited || 0) - (a.edited || 0))
  const home = tab === 0 && !query
  const visibleDrafts = drafts.filter((d) => d.name.toLowerCase().includes(query.toLowerCase().trim()))
  const active = tools.find((t) => t.id === picker)
  const resetSamples = () => {
    setMatches(undefined)
    setItems((old) => [...old, ...samples.filter((s) => !old.some((i) => i.id === s.id))])
  }
  return (
    <div
      className="app"
      onClick={() => more('')}
      onDragOver={(e) => {
        e.preventDefault()
        if (!modal && (!session || picker)) dragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) dragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragging(false)
        if (!modal && (!session || picker)) void open([...e.dataTransfer.files], picker || mode)
      }}
    >
      <input
        type="file"
        ref={input}
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          void open([...(e.target.files || [])], pending.current)
          e.target.value = ''
        }}
      />
      {session ? (
        <Suspense fallback={<div className="veil">{tr('正在加载…')}</div>}>
          <Workspace
            {...session}
            owner={owner}
            onStaged={(info) => setDrafts((old) => [info, ...old.filter((d) => d.id !== info.id)])}
            onRemoveDraft={removeCopy}
            onEdit={edited}
            notice={notice}
            add={(task, fn) => {
              onAdd.current = fn
              pick(task)
            }}
            back={() => start(null)}
          />
        </Suspense>
      ) : (
        <>
          <aside className="sidebar">
            <div className="brand">
              <img src="./logo.svg" />
              纸屿 <strong>PDF</strong>
            </div>
            {nav.map(([name, Ic], i) => (
              <button key={tr(name)} className={tab === i ? 'active' : ''} onClick={() => go(i)}>
                <Ic />
                {tr(name)}
                {i === draftTab && drafts.length > 0 && (
                  <small className="draftCount" aria-hidden="true">
                    {drafts.length}
                  </small>
                )}
              </button>
            ))}
            <div className="sideTitle">{tr('PDF 工具')}</div>
            {tools.map((t) => (
              <button key={t.id} onClick={() => pick(t.id)}>
                <t.icon />
                {tr(t.label)}
              </button>
            ))}
            <div className="spacer" />
            <div className="divider" />
            {user && (
              <button className="aboutButton" onClick={() => show('about')}>
                <Info />
                {tr('关于与更新')} <small>{release.info?.available ? tr('新版') : 'v' + version}</small>
              </button>
            )}
            <button onClick={() => show('help')}>
              <CircleHelp />
              {tr('使用帮助')}
            </button>
            <button onClick={() => show('settings')}>
              <Settings2 />
              {tr('设置')}
            </button>
          </aside>
          <main className="dashboard">
            <header className="title">
              {tab === profileTab ? (
                <>
                  <button className="icon" title={tr('返回工作台')} onClick={() => go(0)}>
                    <ChevronLeft />
                  </button>
                  <h1 style={{ marginRight: 'auto' }}>{tr('个人中心')}</h1>
                </>
              ) : (
                <>
                  <h1>{tr(nav[tab][0])}</h1>
                  <div className="search">
                    <Search size={17} />
                    <input
                      ref={field}
                      value={query}
                      onChange={(e) => search(e.target.value)}
                      placeholder={tab === draftTab ? tr('搜索草稿…') : tr('搜索文件…')}
                    />
                    {query ? (
                      <button onClick={() => search('')}>
                        <X size={15} />
                      </button>
                    ) : (
                      <kbd>Ctrl K</kbd>
                    )}
                  </div>
                  {user && (
                    <button
                      className="accountLink"
                      title={tr('个人中心')}
                      aria-label={tr('个人中心')}
                      onClick={() => go(profileTab)}
                    >
                      <Avatar user={user} />
                      <span>{user.name}</span>
                      <ChevronRight size={15} />
                    </button>
                  )}
                </>
              )}
              <Controls />
            </header>
            <div className="scroll">
              {tab === profileTab && user ? (
                <Profile
                  user={user}
                  setUser={setUser}
                  version={version}
                  about={() => show('about')}
                  notice={notice}
                />
              ) : tab === draftTab ? (
                <div className="body">
                  <header className="section">
                    <p>
                      {draftOffline
                        ? tr('未连接云端，当前仅显示本机缓存。')
                        : tr('登录同一账号可跨设备继续编辑。仅本机草稿可打开后再次暂存以同步。')}
                    </p>
                    <button
                      className="link"
                      disabled={listing}
                      onClick={() => refreshDrafts((x) => x + 1)}
                    >
                      {listing ? tr('刷新中…') : tr('刷新草稿')}
                    </button>
                  </header>
                  <div className="library">
                    <div className="row labels">
                      <span>{tr('文件名称')}</span>
                      <span>{tr('文件大小')}</span>
                      <span>{tr('上次编辑页')}</span>
                      <span>{tr('暂存时间')}</span>
                      <span>{tr('操作')}</span>
                    </div>
                    {visibleDrafts.map((d) => (
                      <div key={d.id} className="row entry" onClick={() => void resumeDraft(d)}>
                        <button className="filename" title={d.name}>
                          <FileBadge />
                          <span>{d.name}</span>
                          <small>
                            {d.synced ? (draftOffline ? tr('缓存') : tr('已同步')) : tr('仅本机')}
                          </small>
                        </button>
                        <span>{size(d.bytes)}</span>
                        <span>
                          {d.page} / {d.pages}
                        </span>
                        <span title={new Date(d.time).toLocaleString(locale)}>{when(d.time)}</span>
                        <div className="actions">
                          <button className="icon" title={tr('继续编辑草稿')}>
                            <FilePenLine />
                          </button>
                          <button
                            className="icon"
                            title={tr('删除草稿')}
                            onClick={(e) => {
                              e.stopPropagation()
                              setDeleting(d)
                            }}
                          >
                            <Trash2 />
                          </button>
                        </div>
                      </div>
                    ))}
                    {!visibleDrafts.length && !listing && (
                      <div className="empty">
                        <Archive size={32} />
                        {query
                          ? tr('没有找到相关草稿')
                          : tr('编辑 PDF 时点击「暂存」，下次可以在这里继续。')}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="body">
                  {home && (
                    <>
                      {drafts[0] && (
                        <button className="resumeDraft" onClick={() => void resumeDraft(drafts[0])}>
                          <FilePenLine size={18} />
                          <strong>{tr('继续编辑')}</strong>
                          <span>{drafts[0].name}</span>
                          <small>
                            {tr('第 {0} 页', drafts[0].page)} · {when(drafts[0].time)}
                          </small>
                          <ChevronRight size={16} />
                        </button>
                      )}
                      <section className="hero">
                        <h2>{tr('拖放 PDF 文件到这里')}</h2>
                        <p>
                          <ShieldCheck size={16} />
                          {tr('本地编辑，点击暂存会同步完整 PDF')}
                        </p>
                        <button className="primary" onClick={() => choose(mode)}>
                          <FolderOpen size={20} />
                          {tr('打开文件')} <kbd>Ctrl O</kbd>
                        </button>
                      </section>
                      <h2 className="section">{tr('常用工具')}</h2>
                      <div className="tools">
                        {tools.map((t) => (
                          <button title={tr(t.desc)} key={t.id} onClick={() => pick(t.id)}>
                            <ToolIcon mode={t.id} />
                            {tr(t.label)}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  <header className="section">
                    <h2>
                      {query
                        ? tr('搜索结果')
                        : tab === 3
                          ? tr('最近编辑')
                          : tab === 2
                            ? tr('我的收藏')
                            : tr('最近打开')}
                    </h2>
                    {home ? (
                      <button className="link" onClick={() => go(1)}>
                        {tr('查看全部')}
                        <ArrowRight size={15} />
                      </button>
                    ) : (
                      <button className="primary" onClick={() => choose(mode)}>
                        <FolderOpen size={17} />
                        {tr('打开文件')}
                      </button>
                    )}
                  </header>
                  <div className="library">
                    <div className="row labels">
                      <span>{tr('文件名称')}</span>
                      <span>{tr('文件大小')}</span>
                      <span>{tr('页数')}</span>
                      <span>{tab === 3 ? tr('编辑时间') : tr('打开时间')}</span>
                      <span>{tr('操作')}</span>
                    </div>
                    {visible.slice(0, home ? 5 : undefined).map((item, i) => (
                      <div key={item.id} className="row entry" onClick={() => open([item], mode)}>
                        <button className="filename" title={item.name}>
                          <FileBadge />
                          <span>{item.name}</span>
                          {sample(item.id) && <small>{tr('示例')}</small>}
                        </button>
                        <span>{size(item.bytes)}</span>
                        <span>{tr('{0} 页', item.pages)}</span>
                        <span title={tab === 3 ? tr('已编辑 {0} 次', item.edits ?? 0) : undefined}>
                          {when(tab === 3 ? item.edited || 0 : item.time)}
                        </span>
                        <div className="actions">
                          <button
                            className="icon"
                            title={item.star ? tr('取消收藏') : tr('收藏')}
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleFavorite(item)
                            }}
                          >
                            <Star
                              size={17}
                              color={item.star ? '#f4aa20' : undefined}
                              fill={item.star ? '#ffbc37' : 'none'}
                            />
                          </button>
                          <button
                            className="icon"
                            title={tr('更多操作')}
                            onClick={(e) => {
                              e.stopPropagation()
                              more(menu === item.id ? '' : item.id)
                            }}
                          >
                            <Ellipsis size={20} />
                          </button>
                          {menu === item.id && (
                            <div
                              className={'menu ' + (i > 0 || home ? 'above' : '')}
                              onClick={(e) => {
                                e.stopPropagation()
                                more('')
                              }}
                            >
                              <button onClick={() => open([item], 'parse')}>
                                <ArrowUpRight />
                                {tr('解析文字')}
                              </button>
                              <button onClick={() => open([item], 'convert')}>
                                <RepeatIcon />
                                {tr('格式转换')}
                              </button>
                              <button onClick={() => forget([item])}>
                                <Trash2 />
                                {tr('移除记录')}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    {!visible.length && (
                      <div className="empty">
                        <FileUp size={32} />
                        {query
                          ? tr('没有找到相关文件')
                          : tab === 3
                            ? tr('编辑 PDF 后，原文件会在这里显示')
                            : tab === 2
                              ? tr('点击文件旁的星标即可收藏')
                              : tr('暂无记录，打开 PDF 后会在这里显示')}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </main>
        </>
      )}
      {deleting && (
        <Modal title={tr('删除草稿？')} close={() => setDeleting(undefined)}>
          <p className="draftName">
            {tr('将删除「{0}」的本机和云端草稿。删除后无法恢复，原文件不受影响。', deleting.name)}
          </p>
          <div className="draftChoices">
            <button className="secondary" onClick={() => setDeleting(undefined)}>
              {tr('取消')}
            </button>
            <button className="primary" disabled={busy} onClick={() => void deleteCopy(deleting)}>
              {tr('确认删除')}
            </button>
          </div>
        </Modal>
      )}
      {picker && (
        <Modal
          title={active ? tr(active.label) : picker === 'second' ? tr('选择对比文档') : tr('添加 PDF')}
          close={() => pick(null)}
        >
          <button className="drop" onClick={() => choose(picker)}>
            <FileUp size={30} />
            <b>{tr('选择 PDF 文件或拖放到此处')}</b>
            <span>{active ? tr(active.desc) : tr('文件仅在本机处理')}</span>
          </button>
          {items.length > 0 && (
            <>
              <h3>{tr('最近打开')}</h3>
              <div className="options">
                {items.map((r) => (
                  <button key={r.id} onClick={() => open([r], picker)}>
                    <FileBadge />
                    <span>{r.name}</span>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            </>
          )}
        </Modal>
      )}
      {modal === 'about' && (
        <About release={release} version={version} notes={notes} close={() => show(null)} />
      )}
      {modal === 'help' && (
        <Modal title={tr('使用帮助')} close={() => show(null)}>
          <p>{tr('按 Ctrl + O 打开文件，Ctrl + K 搜索历史记录。一次拖入多个 PDF 即可合并。')}</p>
          <p>
            {tr(
              '按 Ctrl + Shift + S 暂存并同步完整 PDF 和未确认的文字。登录同一账号，从草稿箱继续编辑。',
            )}
          </p>
          {tools.map((t) => (
            <p key={t.id}>
              <b>{tr(t.label)}　</b>
              {tr(t.desc)}
            </p>
          ))}
          <p>
            {tr(
              '单击编辑原文，或按住鼠标左键跨行拖选后输入替换。按 Enter 应用，Esc 取消。修改时优先匹配原文字体。扫描件和轮廓文字可添加新内容，无法直接改字。请勿用此工具脱敏。',
            )}
          </p>
          <button
            className="primary"
            onClick={() => {
              resetSamples()
              show(null)
              go(0)
              notice(tr('已恢复内置示例'))
            }}
          >
            {tr('恢复示例文档')}
          </button>
        </Modal>
      )}
      {modal === 'settings' && (
        <Modal title={tr('设置')} close={() => show(null)}>
          <label className="setting">
            {tr('界面语言')}
            <LanguageSelect />
          </label>
          <label className="setting">
            {tr('打开文件时进入')}
            <select
              disabled={syncing}
              value={mode}
              onChange={(e) => void savePreferences({ mode: e.target.value as 'parse' | 'edit' })}
            >
              <option value="edit">{tr('编辑 PDF')}</option>
              <option value="parse">{tr('PDF 解析')}</option>
            </select>
          </label>
          <label className="setting">
            {tr('记录最近打开的文件')}
            <input
              type="checkbox"
              checked={keep}
              disabled={syncing}
              onChange={(e) => void savePreferences({ keep: e.target.checked })}
            />
          </label>
          <p>
            {tr(
              '账号同步文件名、大小、页数、收藏及打开和编辑时间。 暂存会同步完整 PDF 和编辑内容，路径保留在本机。清空历史会保留收藏、草稿与原文件。',
            )}
          </p>
          <button
            className="secondary"
            onClick={() => {
              clearHistory()
              notice(tr('已清空历史记录'))
            }}
          >
            {tr('清空历史记录')}
          </button>
        </Modal>
      )}
      {drag && (
        <div className="veil drag">
          <FileUp />
          {tr('松开以导入 PDF')}
        </div>
      )}
      {busy && (
        <div className="veil busy">
          <LoaderCircle className="spin" />
          {deleting ? tr('正在删除草稿…') : tr('正在打开文档…')}
        </div>
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </div>
  )
}
const RepeatIcon = tools[3].icon
function Desktop() {
  useLanguage()
  const [session, setSession] = useState<AccountResult>()
  useEffect(() => {
    window.desktop
      ?.account('session')
      .then(setSession)
      .catch(() => setSession({ error: tr('无法读取登录信息，请重新启动应用。') }))
  }, [])
  function setUser(user: User | null, warning?: string) {
    setSession((old) => ({ ...old, user, error: warning }))
  }
  if (!window.desktop) return <App version="" setUser={setUser} />
  if (!session?.version)
    return (
      <div className="veil">
        {translateMessage(session?.error) || tr('正在启动…')}
        <Controls />
      </div>
    )
  if (!session.user)
    return (
      <Login
        version={session.version}
        onLogin={setUser}
        canMigrate={session.canMigrate}
        warning={session.error}
      />
    )
  return (
    <App
      key={session.user.id}
      user={session.user}
      version={session.version}
      notes={session.notes}
      setUser={setUser}
    />
  )
}
createRoot(document.getElementById('root')!).render(<Desktop />)
