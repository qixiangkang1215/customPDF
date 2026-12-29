import { tr } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { EditorLayer, type EditorProps } from './EditorLayer'
import type { PageViewport } from 'pdfjs-dist'
import { raster, type Doc } from './pdf'
export function Viewer({
  doc,
  n,
  zoom = 1,
  editor,
  thumb = false,
  visible = true,
}: {
  doc: Doc
  n: number
  zoom?: number
  editor?: EditorProps
  thumb?: boolean
  visible?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(!thumb)
  const [err, error] = useState(false)
  const [viewport, setViewport] = useState<PageViewport>()
  useEffect(() => {
    if (!thumb) return
    const observer = new IntersectionObserver((entries) => setReady(entries[0].isIntersecting), {
      rootMargin: '320px',
    })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [thumb])
  useEffect(() => {
    const el = ref.current!
    let active = true
    el.replaceChildren()
    setViewport(undefined)
    error(false)
    if (!ready || !visible || n > doc.pdf.numPages) return
    const controller = new AbortController()
    ;(async () => {
      const vp = (await doc.pdf.getPage(n)).getViewport({ scale: 1 })
      if (!active) return
      el.style.aspectRatio = String(vp.width / vp.height)
      const width = thumb ? 160 : Math.min(3200, Math.max(1100, 1650 * zoom))
      const canvas = await raster(doc, n, width / vp.width, controller.signal)
      if (active) {
        el.replaceChildren(canvas)
        setViewport(vp)
      }
    })().catch(() => {
      if (active) error(true)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [doc, n, ready, visible, thumb, zoom])
  return (
    <div className="sheet" style={{ width: zoom * 100 + '%' }}>
      <div className="paper" ref={ref} />
      {editor && viewport && <EditorLayer {...editor} vp={viewport} doc={doc} n={n} />}
      {(err || n > doc.pdf.numPages) && (
        <div className="missing">{err ? tr('渲染失败') : tr('无此页')}</div>
      )}
    </div>
  )
}
