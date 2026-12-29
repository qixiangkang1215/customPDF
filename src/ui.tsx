import { tr } from './i18n'
import { FileSearch, FilePenLine, Columns2, Repeat2, Combine, Scissors, X, FileText } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Bytes } from './pdf'
import type { AccountResult, Release } from './Account'
import type { DraftResult } from './drafts'
export type Item = {
  id: string
  name: string
  bytes: number
  pages: number
  time: number
  star?: boolean
  edited?: number
  edits?: number
}
export type LoginLog = {
  username: string
  loginTime: number
  ip: string
  status: 'success' | 'failed'
  source: 'login' | 'register'
  logoutTime: number | null
  endReason: 'logout' | 'password_changed' | 'expired' | null
}
export type LibraryAction =
  | 'list'
  | 'favorite'
  | 'edit'
  | 'open'
  | 'remove'
  | 'clear'
  | 'import'
  | 'logs'
  | 'draftList'
  | 'draftRead'
  | 'draftSave'
  | 'draftDelete'
declare global {
  interface Window {
    desktop?: {
      library: (
        action: LibraryAction,
        data?: Record<string, unknown>,
      ) => Promise<
        DraftResult & { error?: string; expired?: boolean; files?: Item[]; logs?: LoginLog[] }
      >
      account: (
        action:
          | 'session'
          | 'login'
          | 'register'
          | 'migrate'
          | 'preferences'
          | 'profile'
          | 'password'
          | 'logout',
        data?: Record<string, unknown>,
      ) => Promise<AccountResult>
      checkUpdates: () => Promise<Release>
      openRelease: (version: string) => Promise<boolean>
      installRelease: (version: string) => Promise<{ executable?: string; error?: string }>
      font: (family: string, bold: boolean, italic: boolean) => Promise<Bytes | null>
      control: (action: string) => void
      onMaximizedChange: (callback: (maximized: boolean) => void) => () => void
      remember: (file: File) => Promise<string | undefined>
      forget: (ids: string[]) => Promise<void>
      reopen: (id: string) => Promise<Bytes | null>
      save: (name: string, data: Bytes, locale: string) => Promise<boolean>
    }
  }
}
export const tools = [
  { id: 'parse', label: 'PDF 解析', icon: FileSearch, color: '#3978f6', desc: '提取文字，查看文档信息' },
  {
    id: 'edit',
    label: '编辑 PDF',
    icon: FilePenLine,
    color: '#8953ed',
    desc: '直接修改原文，插入图片、绘图和整理页面',
  },
  {
    id: 'compare',
    label: '文档对比',
    icon: Columns2,
    color: '#0ca788',
    desc: '逐页对比两份文档的文字和画面',
  },
  {
    id: 'convert',
    label: '格式转换',
    icon: Repeat2,
    color: '#f68a25',
    desc: '导出 PNG、JPG、TXT 或 JSON',
  },
  { id: 'merge', label: '合并 PDF', icon: Combine, color: '#3673ef', desc: '将多份 PDF 合为一份' },
  { id: 'split', label: '拆分 PDF', icon: Scissors, color: '#f0526c', desc: '提取指定页面或逐页拆分' },
] as const
export type Mode = (typeof tools)[number]['id']
export function ExitDialog({
  logout = false,
  cancel,
  confirm,
}: {
  logout?: boolean
  cancel: () => void
  confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      className="modal exitDialog"
      aria-labelledby="exitTitle"
      aria-describedby="exitMessage"
      onCancel={cancel}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <h2 id="exitTitle">{logout ? tr('退出当前账号？') : tr('退出纸屿 PDF？')}</h2>
      <p id="exitMessage">
        {logout
          ? tr('退出后将返回登录页面，已暂存的草稿会保留。')
          : tr('将关闭应用，已保存的文件和草稿会保留。')}
      </p>
      <div className="draftChoices">
        <button className="secondary" onClick={cancel}>
          {tr('取消')}
        </button>
        <button className="primary" onClick={confirm}>
          {tr('确认退出')}
        </button>
      </div>
    </dialog>,
    document.body,
  )
}
export function Controls({ managedClose = false }: { managedClose?: boolean }) {
  const desktop = window.desktop
  const [maximized, setMaximized] = useState(false)
  const [exiting, setExiting] = useState(false)
  const allowed = useRef(false)
  useEffect(() => desktop?.onMaximizedChange(setMaximized), [desktop])
  useEffect(() => {
    if (!desktop || managedClose) return
    function requestExit(e: BeforeUnloadEvent) {
      if (allowed.current) return
      e.preventDefault()
      if (!document.querySelector('.exitDialog')) setExiting(true)
    }
    window.addEventListener('beforeunload', requestExit)
    return () => window.removeEventListener('beforeunload', requestExit)
  }, [desktop, managedClose])
  if (!desktop) return null
  const resize = maximized ? tr('还原') : tr('最大化')
  return (
    <div className="controls">
      {exiting && (
        <ExitDialog
          cancel={() => setExiting(false)}
          confirm={() => {
            allowed.current = true
            desktop.control('close')
          }}
        />
      )}
      <button title={tr('最小化')} aria-label={tr('最小化')} onClick={() => desktop.control('min')}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 8.5h12" />
        </svg>
      </button>
      <button title={resize} aria-label={resize} onClick={() => desktop.control('max')}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          {maximized ? (
            <path d="M2.5 5.5h8v8h-8z M5.5 5.5v-3h8v8h-3" />
          ) : (
            <rect x="2.5" y="2.5" width="11" height="11" />
          )}
        </svg>
      </button>
      <button title={tr('关闭')} aria-label={tr('关闭')} onClick={() => desktop.control('close')}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 3l10 10M13 3 3 13" />
        </svg>
      </button>
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  return (
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="icon" title={tr('关闭窗口')} onClick={close}>
            <X size={19} />
          </button>
        </header>
        {children}
      </div>
    </div>
  )
}
export function FileBadge() {
  return (
    <span className="badge">
      <FileText size={28} strokeWidth={1.5} />
      <b>PDF</b>
    </span>
  )
}
export function ToolIcon({ mode }: { mode: Mode }) {
  const t = tools.find((t) => t.id === mode)!
  return (
    <svg width="42" height="42" viewBox="0 0 44 44" fill="none" style={{ color: t.color }}>
      <defs>
        <linearGradient id={mode} x1="0" y1="0" x2=".75" y2="1">
          <stop stopColor="currentColor" stopOpacity=".65" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      {mode === 'merge' && (
        <rect
          x="3"
          y="9"
          width="24"
          height="30"
          rx="5"
          fill="currentColor"
          opacity=".32"
          transform="rotate(-9 15 23)"
        />
      )}
      <path fill={'url(#' + mode + ')'} d="M8 9Q8 4 13 4H26L36 14V35Q36 40 31 40H13Q8 40 8 35Z" />
      <path d="M26 4V10Q26 14 30 14H36" fill="#fff" opacity=".62" />
      <g stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        {mode === 'parse' && <path d="M15 16H23M15 22H25M15 28H20" />}
        {mode === 'edit' && <path d="M15 16H22M15 22H20" />}
        {mode === 'compare' && <path d="M14 18h6v13h-6zm11 0h5v13h-5z" fill="white" strokeWidth=".7" />}
        {mode === 'convert' && <path d="M14 20h16l-4-4m4 12H14l4 4" />}
        {mode === 'merge' && <path d="M16 24H28M22 18V30" />}
        {mode === 'split' && <path d="M9 24H35" strokeDasharray="2 4" />}
      </g>
      {mode === 'parse' && (
        <g stroke="#205ddb" strokeWidth="3">
          <circle cx="31" cy="29" r="7" fill="#dfedff" />
          <path d="M36 34L41 39" strokeLinecap="round" />
        </g>
      )}
      {mode === 'edit' && (
        <path
          d="m22 39 2-8 13-13q2-2 4 0l1 1q2 2 0 4L29 37Z"
          fill="#6331ce"
          stroke="white"
          strokeWidth="1.5"
        />
      )}
      {mode === 'split' && (
        <Scissors x="20" y="17" size="24" color="#ad2548" fill="#ffe7ed" strokeWidth="2.5" />
      )}
    </svg>
  )
}
