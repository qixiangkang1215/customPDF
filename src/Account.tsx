import { tr, locale, translateMessage } from './i18n'
import { LanguageSelect } from './LanguageSelect'
import { useEffect, useState, useRef, type FormEvent } from 'react'
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  LockKeyhole,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserRound,
  ExternalLink,
  CircleArrowUp,
  Monitor,
  ChevronRight,
} from 'lucide-react'
import { Controls, ExitDialog, Modal, type LoginLog } from './ui'
import './account.css'

export type User = {
  id: string
  username: string
  name: string
  email: string
  phone: string
  color: number
  legacy: boolean
  localId: string
  keep: boolean
  mode: 'edit' | 'parse'
  skippedVersion: string | null
}
export type AccountResult = {
  localOnly?: boolean
  expired?: boolean
  user?: User | null
  error?: string
  version?: string
  notes?: string
  canMigrate?: boolean
}
export type Release = {
  error?: string
  available?: boolean
  canInstall?: boolean
  version?: string
  notes?: string
  url?: string
  online?: boolean
}
const colors = ['#3367e5', '#6c58cd', '#138576', '#bd642a', '#b24975']
const failure = '操作失败，请稍后重试'
export function Avatar({ user }: { user: User }) {
  return (
    <span className="avatar" style={{ background: colors[user.color] }}>
      {Array.from(user.name)[0]?.toUpperCase()}
    </span>
  )
}
function Password({ label, id, fresh = false }: { label: string; id: string; fresh?: boolean }) {
  const [visible, toggle] = useState(false)
  return (
    <div className="accountField">
      <label htmlFor={id}>{label}</label>
      <div className="withIcon">
        <LockKeyhole size={18} />
        <input
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          required
          maxLength={128}
          autoComplete={fresh ? 'new-password' : 'current-password'}
          placeholder={fresh ? tr('至少 8 位字符') : tr('请输入密码')}
        />
        <button
          type="button"
          title={visible ? tr('隐藏密码') : tr('显示密码')}
          onClick={() => toggle(!visible)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </div>
  )
}
export function Login({
  version,
  onLogin,
  canMigrate,
  warning,
}: {
  version: string
  onLogin: (u: User) => void
  canMigrate?: boolean
  warning?: string
}) {
  const [register, setRegister] = useState(false)
  const [migrate, setMigrate] = useState(false)
  const [error, warn] = useState(warning || '')
  const [busy, setBusy] = useState(false)
  const [username, setName] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = Object.fromEntries(new FormData(e.currentTarget))
    if (register && data.password !== data.repeat) return warn('两次输入的密码不一致')
    setBusy(true)
    warn('')
    try {
      const result = await window.desktop!.account(
        migrate ? 'migrate' : register ? 'register' : 'login',
        {
          username,
          password: data.password,
        },
      )
      if (result.user) onLogin(result.user)
      else warn(result.error || failure)
    } catch {
      warn(failure)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="loginPage">
      <header>
        <div className="brand">
          <img src="./logo.svg" alt="" />
          纸屿 <strong>PDF</strong>
        </div>
        <LanguageSelect />
        <Controls />
      </header>
      <section className="welcome">
        <div>
          <h1>{tr('专注阅读，自在编辑')}</h1>
          <p>{tr('从一页文字，到一整份 PDF。')}</p>
        </div>
      </section>
      <section className="authPane">
        <form className="accountForm" key={String(register) + String(migrate)} onSubmit={submit}>
          <h2>{migrate ? tr('迁移本机账号') : register ? tr('创建账号') : tr('欢迎回来')}</h2>
          <p>
            {migrate
              ? tr('输入旧账号和密码以同步资料和文件记录。点击暂存会同步完整 PDF。')
              : register
                ? tr('注册后可在连接同一服务的电脑上登录。')
                : tr('登录后同步收藏和文件记录。点击暂存会同步完整 PDF 和编辑内容。')}
          </p>
          <div className="accountField">
            <label htmlFor="username">{tr('账号')}</label>
            <div className="withIcon">
              <UserRound size={18} />
              <input
                autoFocus
                id="username"
                autoComplete="username"
                required
                maxLength={32}
                value={username}
                placeholder={
                  register
                    ? tr('2–32 位，支持中文、字母和数字')
                    : migrate
                      ? tr('请输入原本机账号')
                      : tr('请输入账号')
                }
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>
          <Password id="password" label={tr('密码')} fresh={register} />
          {register && <Password id="repeat" label={tr('确认密码')} fresh />}
          <div className="accountError" role="alert">
            {translateMessage(error)}
          </div>
          <button className="primary" disabled={busy}>
            {busy
              ? tr('请稍候…')
              : migrate
                ? tr('确认迁移并登录')
                : register
                  ? tr('注册并登录')
                  : tr('登录')}
            <ArrowRight size={18} />
          </button>
          <div className="swapAuth">
            {register || migrate ? tr('已有账号？') : tr('首次使用？')}
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => {
                setRegister(!register && !migrate)
                setMigrate(false)
                warn('')
              }}
            >
              {register || migrate ? tr('返回登录') : tr('创建账号')}
            </button>
            {canMigrate && !register && !migrate && (
              <button
                type="button"
                disabled={busy}
                className="link"
                style={{ marginLeft: 20 }}
                onClick={() => {
                  setMigrate(true)
                  warn('')
                }}
              >
                {tr('迁移本机账号')}
              </button>
            )}
          </div>
        </form>
        <footer>
          <ShieldCheck size={16} /> {tr('文档在本地处理')} <span>v{version}</span>
        </footer>
      </section>
    </main>
  )
}

function LoginHistory() {
  const [logs, setLogs] = useState<LoginLog[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    window
      .desktop!.library('logs')
      .then((result) => {
        if (!active) return
        if (result.logs) setLogs(result.logs)
        else setError(result.error || failure)
      })
      .catch(() => {
        if (active) setError(failure)
      })
    return () => {
      active = false
    }
  }, [])
  if (!logs?.length)
    return <p>{translateMessage(error) || (logs ? tr('暂无登录记录') : tr('正在读取登录记录…'))}</p>
  const date = (ms: number) => new Date(ms).toLocaleString(locale, { hour12: false })
  const reasons = { logout: tr('已退出'), expired: tr('已过期'), password_changed: tr('改密失效') }
  return (
    <div className="loginHistory">
      <p>{tr('最近 100 条记录 · 本机运行的后台通常显示 127.0.0.1')}</p>
      <table>
        <thead>
          <tr>
            <th>{tr('登录时间')}</th>
            <th>{tr('来源 IP')}</th>
            <th>{tr('状态')}</th>
            <th>{tr('会话结束时间')}</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((row, i) => (
            <tr key={i}>
              <td>{date(row.loginTime)}</td>
              <td>{row.ip}</td>
              <td className={row.status}>
                {row.status === 'failed'
                  ? tr('失败')
                  : row.endReason
                    ? reasons[row.endReason]
                    : row.source === 'register'
                      ? tr('注册登录')
                      : tr('成功')}
              </td>
              <td>{row.logoutTime ? date(row.logoutTime) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Profile({
  user,
  setUser,
  version,
  about,
  notice,
}: {
  user: User
  setUser: (u: User | null, warning?: string) => void
  version: string
  about: () => void
  notice: (s: string) => void
}) {
  const [section, change] = useState(0)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const password = section === 1
  const [color, choose] = useState(user.color)
  const [error, warn] = useState('')
  const [busy, pending] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = Object.fromEntries(new FormData(form))
    if (password && data.password !== data.repeat) return warn('两次输入的密码不一致')
    const input = password
      ? { oldPassword: data.oldPassword, password: data.password }
      : {
          color,
          name: String(data.name).trim(),
          email: String(data.email).trim(),
          phone: String(data.phone).trim(),
        }
    pending(true)
    warn('')
    try {
      const result = await window.desktop!.account(password ? 'password' : 'profile', input)
      if (result.expired) return setUser(null)
      if (!result.user) return warn(result.error || failure)
      setUser(result.user)
      if (password) form.reset()
      notice(password ? tr('密码已更新') : tr('个人资料已保存'))
    } catch {
      warn(failure)
    } finally {
      pending(false)
    }
  }
  async function logout() {
    setConfirmLogout(false)
    pending(true)
    try {
      const result = await window.desktop!.account('logout')
      if (result.error) return warn(result.error)
      setUser(null, result.localOnly ? tr('本机已退出，服务端未确认退出时间。') : undefined)
    } catch {
      warn(failure)
    } finally {
      pending(false)
    }
  }
  return (
    <section className="profilePage">
      <aside>
        <Avatar user={user} />
        <h2>{user.name}</h2>
        <p>@{user.username}</p>
        <button className="versionLink" onClick={about}>
          纸屿 PDF　v{version} <ChevronRight size={15} />
        </button>
        <button className="secondary" onClick={() => setConfirmLogout(true)} disabled={busy}>
          <LogOut size={16} />
          {tr('退出登录')}
        </button>
      </aside>
      {confirmLogout && <ExitDialog logout cancel={() => setConfirmLogout(false)} confirm={logout} />}
      <div className="profileDetails">
        <nav>
          {[tr('个人资料'), tr('修改密码'), tr('登录记录')].map((title, i) => (
            <button
              key={title}
              disabled={busy}
              className={section === i ? 'chosen' : ''}
              onClick={() => {
                change(i)
                warn('')
                choose(user.color)
              }}
            >
              {title}
            </button>
          ))}
        </nav>
        {section === 2 ? (
          <LoginHistory />
        ) : (
          <form className="accountForm" key={String(password)} onSubmit={submit}>
            {password ? (
              <>
                <Password id="oldPassword" label={tr('当前密码')} />
                <Password id="password" label={tr('新密码')} fresh />
                <Password id="repeat" label={tr('确认新密码')} fresh />
              </>
            ) : (
              <>
                <div className="accountField">
                  <span>{tr('头像颜色')}</span>
                  <div className="avatarColors">
                    {colors.map((c, i) => (
                      <button
                        type="button"
                        key={c}
                        style={{ background: c }}
                        aria-pressed={color === i}
                        aria-label={[tr('蓝色'), tr('紫色'), tr('绿色'), tr('橙色'), tr('粉色')][i]}
                        onClick={() => choose(i)}
                      >
                        {color === i && <Check size={16} />}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="accountField">
                  {tr('昵称')}
                  <input name="name" required defaultValue={user.name} maxLength={32} />
                </label>
                <label className="accountField">
                  {tr('邮箱')}
                  <input
                    name="email"
                    type="email"
                    defaultValue={user.email}
                    placeholder={tr('选填')}
                    maxLength={128}
                  />
                </label>
                <label className="accountField">
                  {tr('联系电话')}
                  <input
                    name="phone"
                    type="tel"
                    defaultValue={user.phone}
                    placeholder={tr('选填')}
                    maxLength={25}
                  />
                </label>
              </>
            )}
            <div className="accountError" role="alert">
              {translateMessage(error)}
            </div>
            <button className="primary" disabled={busy}>
              {password ? tr('更新密码') : tr('保存资料')}
            </button>
          </form>
        )}
      </div>
    </section>
  )
}

export function useRelease(user: User | undefined, save: (patch: Partial<User>) => Promise<boolean>) {
  const [info, setInfo] = useState<Release>()
  const [checking, loading] = useState(false)
  const [prompt, setPrompt] = useState(false)
  const pending = useRef(false)
  async function check(manual = false) {
    if (!window.desktop || pending.current) return
    pending.current = true
    loading(true)
    try {
      const result = await window.desktop.checkUpdates()
      setInfo(result)
      if (!manual && result.available && result.version && user?.skippedVersion !== result.version) {
        setPrompt(true)
      } else setPrompt(false)
      return result
    } catch {
      setInfo({ error: tr('暂时无法检查更新') })
    } finally {
      loading(false)
      pending.current = false
    }
  }
  useEffect(() => {
    void check()
    const timer = window.setInterval(() => void check(), 6 * 3600000)
    return () => clearInterval(timer)
  }, [user?.id, user?.skippedVersion])
  async function skip() {
    if (!info?.version || !(await save({ skippedVersion: info.version }))) return false
    setPrompt(false)
    return true
  }
  return { info, checking, prompt, setPrompt, check, skip }
}

function UpdatePrompt({
  info,
  current,
  cancel,
  close,
}: {
  info: Release
  current: string
  cancel: () => void
  close: () => void
}) {
  const [download, setDownload] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const [installed, setInstalled] = useState('')
  async function open() {
    warn('')
    try {
      if (await window.desktop!.openRelease(info.version!)) {
        if (info.canInstall) setDownload(true)
        else close()
        return
      }
    } catch {
      /* 提示用户重试 */
    }
    warn(tr('无法打开下载页，请重新检查更新'))
  }
  async function install() {
    warn('')
    setBusy(true)
    try {
      const result = await window.desktop!.installRelease(info.version!)
      if (result.executable) setInstalled(result.executable)
      if (result.error) warn(translateMessage(result.error))
    } catch {
      warn(tr('版本已变化，请重新检查更新'))
    } finally {
      setBusy(false)
    }
  }
  const title = installed
    ? tr('新版已就绪')
    : download
      ? tr('下载完成后选择安装包')
      : info.canInstall
        ? tr('下载并安装新版本？')
        : tr('下载新版本？')
  return (
    <Modal title={title} close={close}>
      <div className="releaseInfo">
        <img src="./logo.svg" alt="" />
        <div>
          <h2>纸屿 PDF v{info.version}</h2>
          <span>
            {tr('当前版本 v')}
            {current}
          </span>
        </div>
      </div>
      {installed ? (
        <>
          <p>{tr('请保存工作并退出旧版，再运行以下程序。')}</p>
          <p className="releaseNotes">{installed}</p>
          <div className="releaseActions">
            <button className="primary" onClick={close}>
              {tr('关闭')}
            </button>
          </div>
        </>
      ) : (
        <>
          {!download && (
            <p className="releaseNotes">{info.notes?.split('\n').map(translateMessage).join('\n')}</p>
          )}
          <div className="updateGuide">
            {download ? (
              <strong>纸屿 PDF-{info.version}-win-x64.7z</strong>
            ) : (
              <div>{tr('请在浏览器中登录有仓库访问权限的 GitHub 账号。')}</div>
            )}
            <div>
              {info.canInstall
                ? tr('选择下载的 7z 后，将校验并解压到压缩包旁的新目录，保留旧版。')
                : tr('此更新仅支持手动下载安装。')}
            </div>
          </div>
          {error && (
            <p className="updateError" role="alert">
              {error}
            </p>
          )}
          {busy ? (
            <p className="updateStatus" role="status">
              <RefreshCw className="spin" size={16} />
              {tr('正在校验并解压…')}
            </p>
          ) : (
            <div className="releaseActions">
              <button className="link" onClick={cancel}>
                {tr('取消')}
              </button>
              {info.canInstall && !download && (
                <button className="secondary" onClick={install}>
                  {tr('已下载，选择 7z')}
                </button>
              )}
              <button className={download && info.canInstall ? 'secondary' : 'primary'} onClick={open}>
                {download ? tr('重新下载') : tr('确认下载')} <ExternalLink />
              </button>
              {download && info.canInstall && (
                <button className="primary" onClick={install}>
                  {tr('选择 7z 并安装')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

export function About({
  release,
  version,
  notes,
  close,
}: {
  release: ReturnType<typeof useRelease>
  version: string
  notes?: string
  close: () => void
}) {
  const { info, checking, check, skip } = release
  const [confirm, setConfirm] = useState<string>()
  if (info?.available && info.url && info.version && confirm === info.version) {
    return (
      <UpdatePrompt info={info} current={version} close={close} cancel={() => setConfirm(undefined)} />
    )
  }
  return (
    <Modal title={info?.available ? tr('发现新版本') : tr('关于与更新')} close={close}>
      <div className="releaseInfo">
        <img src="./logo.svg" alt="" />
        <div>
          <h2>纸屿 PDF</h2>
          <span>
            {tr('当前版本 v')}
            {version}
          </span>
        </div>
      </div>
      {info?.available ? (
        <>
          <h3>纸屿 PDF v{info.version}</h3>
          <p className="releaseNotes">
            {info.notes?.split('\n').map(translateMessage).join('\n') || tr('有新版本可用。')}
          </p>
          {!info.url && <p role="status">{tr('暂未提供下载链接')}</p>}
          <div className="releaseActions">
            <button
              className="link"
              onClick={async () => {
                if (await skip()) close()
              }}
            >
              {tr('跳过此版本')}
            </button>
            <button className="secondary" onClick={close}>
              {tr('稍后提醒')}
            </button>
            {info.url && (
              <button className="primary" disabled={checking} onClick={() => setConfirm(info.version)}>
                {info.canInstall ? tr('下载并安装') : tr('前往下载')}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="updateStatus">
            <Monitor size={17} />
            {checking ? tr('正在检查更新…') : translateMessage(info?.error) || tr('已是最新版本')}
          </p>
          {notes && (
            <>
              <h3>{tr('本版更新')}</h3>
              <p className="releaseNotes">{notes.split('\n').map(translateMessage).join('\n')}</p>
            </>
          )}
        </>
      )}
      <button
        className="versionCheck"
        disabled={checking}
        onClick={async () => {
          const result = await check(true)
          if (result?.available && result.url) setConfirm(result.version)
        }}
      >
        {checking ? <RefreshCw className="spin" size={16} /> : <CircleArrowUp size={17} />}
        {checking ? tr('正在检查更新…') : tr('检查更新')}
      </button>
    </Modal>
  )
}
