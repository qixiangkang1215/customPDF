import { tr } from './i18n'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { Check, X, Bold, Trash2, Move } from 'lucide-react'
import type { PageViewport } from 'pdfjs-dist'
import { parse, raster, errorText, type Doc } from './pdf'
import { inputFamily } from './fontStyle'
import { beginTextSelection, type TextRange } from './textSelection'
import {
  type TextBlock,
  type Point,
  type Drawing,
  type Brush,
  type Edit,
  type ImageFile,
  type Shape,
  boxOf,
  arrowHead,
  textArea,
  defaultSpacing,
  lineSpacing,
  paragraphLines,
} from './editing'
export type Tool = 'edit' | 'text' | Shape
export type Draft = { original: TextBlock; block: TextBlock; selection?: TextRange }
export type EditorProps = {
  tool: Tool
  brush: Brush
  image?: ImageFile
  draft?: Draft
  textForm: RefObject<HTMLFormElement | null>
  setDraft: (v?: Draft) => void
  apply: (a: Edit) => void
  commit: () => void
  report?: (n: number) => void
}

// Render a temporary copy of the page behind the live input. This uses the
// same object transforms as export and only changes when the line count changes.
function FlowPreview({
  doc,
  n,
  vp,
  original,
  x,
  y,
  size,
  spacing,
  lines,
  reportAdded,
}: {
  doc: Doc
  n: number
  vp: PageViewport
  original: TextBlock
  x: number
  y: number
  size: number
  spacing: number
  lines: number
  reportAdded: (count: number) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [message, warn] = useState('')
  useEffect(() => {
    let active = true
    const node = host.current!
    async function render() {
      const { prepareParagraph } = await import('./nativeText')
      if (!active) return
      const { data: bytes, plan } = await prepareParagraph(
        doc.data,
        n,
        vp,
        original,
        { ...original, x, y, size, spacing },
        lines,
        true,
      )
      if (!active) return
      reportAdded(plan.added)
      if (!original.ids.length) return
      const preview = await parse(doc.name, bytes)
      try {
        if (!active) return
        const canvas = await raster(
          preview,
          n,
          (node.closest('.sheet')?.querySelector('canvas')?.width ?? 1650) / vp.width,
        )
        if (active) {
          node.replaceChildren(canvas)
          warn('')
        }
      } finally {
        preview.close()
      }
    }
    const timer = window.setTimeout(
      () =>
        render().catch((e) => {
          if (active) warn(errorText(e))
        }),
      45,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [doc, n, vp, original, x, y, size, spacing, lines, reportAdded])
  return (
    <>
      <div className="flowPreview" ref={host} aria-hidden="true" />
      {message && (
        <div className="toast" role="alert">
          {message}
        </div>
      )}
    </>
  )
}

function Input({
  draft,
  textForm,
  setDraft,
  commit,
  apply,
  scale,
  vp,
  doc,
  n,
}: EditorProps & { draft: Draft; scale: number; vp: PageViewport; doc: Doc; n: number }) {
  const { block: b, original } = draft
  const input = useRef<HTMLTextAreaElement>(null)
  const start = useRef<Point | null>(null)
  function change(p: Partial<TextBlock>) {
    setDraft({ original, block: { ...b, ...p } })
  }
  const rad = (b.angle * Math.PI) / 180
  const x = b.x * scale,
    y = b.y * scale
  const size = Math.max(3, b.size)
  const height = size * scale
  const spacing = lineSpacing(b)
  // CSS distributes extra leading equally above and below the glyphs.
  // Keep the first baseline fixed as the distance between lines changes.
  const baseline = height * (1.07 + (spacing - defaultSpacing) / 2)
  const lineHeight = height * spacing
  const area = textArea(b, vp)
  const width = area.width * scale
  const [fieldHeight, measure] = useState(lineHeight)
  const [lines, setLines] = useState(1)
  const [added, reportAdded] = useState(0)
  const preview = lines > 1 || !!original.span || (!original.ids.length && size * 0.24 > area.depth)
  useLayoutEffect(() => {
    if (!textForm.current) return
    const wrapped = new FormData(textForm.current).get('text')
    if (typeof wrapped === 'string') setLines(paragraphLines(wrapped))
  }, [original, b, size, fieldHeight, scale, textForm])
  useLayoutEffect(() => {
    const node = input.current!
    node.focus({ preventScroll: true })
    const range = draft.selection
    if (range) node.setSelectionRange(range.start, range.end, range.direction)
    else node.select()
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.height))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const top = y + Math.min(Math.sin(rad) * width, 0) - baseline
  const left = x + Math.min(Math.cos(rad) * width, 0)
  const toolbar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = input.current!
    const panel = node.closest('.canvasArea')!
    const frame = panel.getBoundingClientRect(),
      box = node.getBoundingClientRect()
    if (box.height + 80 <= frame.height && box.bottom > frame.bottom - 18)
      panel.scrollTop += box.bottom - frame.bottom + 18
  }, [fieldHeight])
  useEffect(() => {
    const t = toolbar.current!,
      panel = t.closest('.canvasArea')!
    function place() {
      const frame = panel.getBoundingClientRect(),
        page = t.parentElement!.getBoundingClientRect()
      const padding = 10
      const minY = frame.top - page.top + padding
      const maxY = frame.bottom - page.top - t.offsetHeight - padding
      const above = top - t.offsetHeight - 10
      const minX = frame.left - page.left + padding,
        maxX = frame.right - page.left - t.offsetWidth - padding
      const below = top + fieldHeight + 10
      const preferred = above < minY && below <= maxY ? below : above
      const position = Math.max(minY, Math.min(maxY, preferred))
      t.style.top = Math.max(0, Math.min(page.height - t.offsetHeight, position)) + 'px'
      t.style.left = Math.max(minX, Math.min(maxX, left - 4)) + 'px'
    }
    place()
    panel.addEventListener('scroll', place)
    return () => panel.removeEventListener('scroll', place)
  }, [top, left, fieldHeight, added])
  return (
    <>
      {preview && (
        <FlowPreview
          doc={doc}
          n={n}
          vp={vp}
          original={original}
          x={b.x}
          y={b.y}
          size={size}
          spacing={spacing}
          lines={lines}
          reportAdded={reportAdded}
        />
      )}
      <form ref={textForm} onSubmit={(e) => e.preventDefault()}>
        <textarea
          ref={input}
          rows={1}
          name="text"
          wrap="hard"
          aria-label={tr('页面文字')}
          className="pageInput"
          value={b.text}
          spellCheck={false}
          onChange={(e) => change({ text: e.target.value.replace(/\t/g, '    ') })}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              commit()
            }
          }}
          style={{
            left: x,
            top: y - baseline,
            minWidth: Math.min(width, Math.max(original.width * scale + 6, 56)),
            maxWidth: width,
            minHeight: lineHeight,
            maxHeight: 'min(55vh, ' + Math.max(lineHeight, area.depth * scale + baseline) + 'px)',
            lineHeight: spacing,
            color:
              b.color +
              Math.round((b.opacity ?? 1) * 255)
                .toString(16)
                .padStart(2, '0'),
            fontSize: height,
            fontFamily: inputFamily(b),
            fontStyle: b.italic ? 'italic' : 'normal',
            fontWeight: b.bold ? 700 : 400,
            transformOrigin: '0 ' + baseline + 'px',
            transform: 'rotate(' + b.angle + 'deg)',
          }}
        />
      </form>
      <div className="textBar" ref={toolbar}>
        {preview && added > 0 && (
          <span className="pageCount" role="status">
            {tr('将新增 {0} 页', added)}
          </span>
        )}
        <button
          title={tr('拖动文字')}
          className="grip"
          onPointerDown={(e) => {
            e.preventDefault()
            start.current = { x: e.clientX - x, y: e.clientY - y }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!start.current) return
            change({
              x: Math.min(vp.width - 2, Math.max(0, (e.clientX - start.current.x) / scale)),
              y: Math.min(vp.height - 2, Math.max(2, (e.clientY - start.current.y) / scale)),
            })
          }}
          onLostPointerCapture={() => (start.current = null)}
        >
          <Move />
        </button>
        <input
          type="number"
          aria-label={tr('字号')}
          title={tr('字号（pt）')}
          min={3}
          max={300}
          step="any"
          value={b.size || ''}
          onChange={(e) => change({ size: Math.min(300, Math.max(0, +e.target.value)) })}
          onBlur={() => {
            if (b.size < 3) change({ size: 3 })
          }}
        />
        <label className="spacingControl" title={tr('行距（字号的倍数）')}>
          {tr('行距')}
          <input
            type="number"
            aria-label={tr('行距')}
            min={1}
            max={3}
            step={0.05}
            defaultValue={Number(spacing.toFixed(3))}
            onChange={(e) => {
              const value = e.target.valueAsNumber
              if (value >= 1 && value <= 3) change({ spacing: value })
            }}
            onBlur={(e) => {
              e.target.value = String(Number(spacing.toFixed(3)))
            }}
          />
        </label>
        <button
          title={tr('粗体')}
          className={b.bold ? 'selected' : ''}
          onClick={() => change({ bold: !b.bold })}
        >
          <Bold />
        </button>
        <input
          aria-label={tr('文字颜色')}
          type="color"
          value={b.color}
          onChange={(e) => change({ color: e.target.value })}
        />
        {original.ids.length > 0 && (
          <button
            title={tr('删除文字')}
            className="danger"
            onClick={() => {
              const field = input.current!
              if (
                field.selectionStart !== field.selectionEnd &&
                field.selectionEnd - field.selectionStart < field.value.length
              ) {
                field.setRangeText('')
                const text = new FormData(textForm.current!).get('text') as string
                apply({ kind: 'text', original, block: { ...b, text: text.replace(/\r\n?/g, '\n') } })
              } else apply({ kind: 'text', original, block: { ...original, text: '' } })
            }}
          >
            <Trash2 />
          </button>
        )}
        <i />
        <button title={tr('取消 (Esc)')} onClick={() => setDraft()}>
          <X />
        </button>
        <button title={tr('应用 (Enter)')} className="accept" onClick={commit}>
          <Check />
        </button>
      </div>
    </>
  )
}

function Preview({ d, vp, imageUrl }: { d: Drawing; vp: PageViewport; imageUrl: string }) {
  const { x, y, w, h } = boxOf(d.points)
  const coords = (pts: Point[]) => pts.map((p) => p.x + ',' + p.y).join(' ')
  return (
    <svg viewBox={'0 0 ' + vp.width + ' ' + vp.height} className="preview" preserveAspectRatio="none">
      <g
        fill="none"
        stroke={d.color}
        strokeWidth={d.weight}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {d.kind === 'mark' ? (
          <rect x={x} y={y} width={w} height={h} fill={d.color} stroke="none" opacity=".37" />
        ) : d.kind === 'image' ? (
          <image x={x} y={y} width={w} height={h} href={imageUrl} />
        ) : d.kind === 'rect' ? (
          <rect x={x} y={y} width={w} height={h} />
        ) : d.kind === 'ellipse' ? (
          <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} />
        ) : (
          <>
            <polyline points={coords(d.points)} />
            {d.kind === 'arrow' &&
              arrowHead(d.points, d.weight).map((p, i) => (
                <polyline key={i} points={coords([d.points.at(-1)!, p])} />
              ))}
          </>
        )}
      </g>
    </svg>
  )
}

function TextTargets({
  blocks,
  scale,
  setDraft,
}: {
  blocks: TextBlock[]
  scale: number
  setDraft: EditorProps['setDraft']
}) {
  const [marks, highlight] = useState<Map<TextBlock, { left: number; width: number }>>()
  const drag = useRef<
    | {
        id: number
        x: number
        y: number
        update: ReturnType<typeof beginTextSelection>
        frame: number
        moved: boolean
      }
    | undefined
  >(undefined)
  function cancel() {
    if (drag.current) cancelAnimationFrame(drag.current.frame)
    drag.current = undefined
    highlight(undefined)
  }
  useEffect(
    () => () => {
      if (drag.current) cancelAnimationFrame(drag.current.frame)
    },
    [],
  )
  function position(node: HTMLElement, x: number, y: number) {
    const page = node.closest('.editorLayer')!.getBoundingClientRect()
    return { x: (x - page.left) / scale, y: (y - page.top) / scale }
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current
    if (!gesture || gesture.id !== e.pointerId) return
    const node = e.currentTarget,
      { clientX: x, clientY: y } = e
    if (!gesture.moved && Math.hypot(gesture.x - x, gesture.y - y) < 3) return
    gesture.moved = true
    cancelAnimationFrame(gesture.frame)
    const panel = node.closest('.canvasArea')!
    const paint = () => {
      if (drag.current !== gesture || !node.isConnected) return
      const box = panel.getBoundingClientRect()
      // Stop at the current page so virtualization cannot release the drag target.
      const page = node.closest('.editorLayer')!.getBoundingClientRect()
      const step = (v: number, min: number, max: number, start: number, end: number) =>
        Math.max(
          -14,
          Math.min(0, start - min),
          Math.min(14, Math.max(0, end - max), Math.min(0, v - min - 22) + Math.max(0, v - max + 22)),
        )
      const dx = step(x, box.left, box.right, page.left, page.right),
        dy = step(y, box.top, box.bottom, page.top, page.bottom)
      const top = panel.scrollTop,
        left = panel.scrollLeft
      if (dx || dy) panel.scrollBy(dx, dy)
      highlight(gesture.update(position(node, x, y)).highlights)
      if (top !== panel.scrollTop || left !== panel.scrollLeft)
        gesture.frame = requestAnimationFrame(paint)
    }
    paint()
  }
  return blocks.map((b) => {
    const mark = marks?.get(b)
    return (
      <button
        key={b.ids[0]}
        className="hit"
        aria-label={tr('编辑原文 ') + b.text}
        onClick={() => setDraft({ block: b.paragraph ?? b, original: b.paragraph ?? b })}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          const node = e.currentTarget
          node.setPointerCapture(e.pointerId)
          drag.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            moved: false,
            frame: 0,
            update: beginTextSelection(blocks, b, position(node, e.clientX, e.clientY)),
          }
        }}
        onPointerMove={move}
        onPointerUp={(e) => {
          const gesture = drag.current
          if (gesture?.id !== e.pointerId) return
          cancel()
          if (!gesture.moved) return
          const result = gesture.update(position(e.currentTarget, e.clientX, e.clientY))
          setDraft(result.draft())
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        style={{
          left: b.x * scale,
          top: (b.y - b.size) * scale,
          width: Math.max(5, b.width * scale),
          height: b.size * scale * 1.3,
          transformOrigin: '0 ' + b.size * scale + 'px',
          transform: 'rotate(' + b.angle + 'deg)',
        }}
      >
        {mark && (
          <span
            className="selectedText"
            style={{ left: mark.left * scale, width: mark.width * scale }}
          />
        )}
      </button>
    )
  })
}

export function EditorLayer(props: EditorProps & { doc: Doc; n: number; vp: PageViewport }) {
  const { doc, n, vp, tool, draft, setDraft, brush, image, apply, report } = props
  const layer = useRef<HTMLDivElement>(null)
  const [scale, resize] = useState(1)
  const [blocks, show] = useState<TextBlock[]>([])
  const [count, setCount] = useState(-1)
  useEffect(() => report?.(count), [report, count])
  const [drawing, preview] = useState<Drawing>()
  const [imageUrl, url] = useState('')
  const path = useRef<Point[]>([])
  useLayoutEffect(() => {
    resize(layer.current!.getBoundingClientRect().width / vp.width)
    const o = new ResizeObserver(([entry]) => resize(entry.contentRect.width / vp.width))
    o.observe(layer.current!)
    return () => o.disconnect()
  }, [vp])
  useEffect(() => {
    let alive = true
    setCount(-1)
    show([])
    import('./nativeText')
      .then((lib) => (alive ? lib.inspectText(doc.data, n, vp) : []))
      .then((list) => {
        if (alive) {
          show(list)
          setCount(list.length)
        }
      })
      .catch((e) => {
        if (alive) {
          console.warn(e)
          setCount(-2)
        }
      })
    return () => {
      alive = false
    }
  }, [doc, n, vp])
  useEffect(() => {
    if (!image) return
    const object = URL.createObjectURL(new Blob([image.data]))
    url(object)
    return () => URL.revokeObjectURL(object)
  }, [image])
  function where(e: PointerEvent | React.MouseEvent) {
    const r = layer.current!.getBoundingClientRect()
    return {
      x: Math.min(vp.width, Math.max(0, (e.clientX - r.left) / scale)),
      y: Math.min(vp.height, Math.max(0, (e.clientY - r.top) / scale)),
    }
  }
  function shape(p: Point): Drawing | undefined {
    const a = path.current[0]
    if (!a || tool === 'edit' || tool === 'text') return
    let points = [a, p]
    if (tool === 'image' && image) {
      const dx = p.x - a.x,
        dy = p.y - a.y
      const width = Math.min(Math.abs(dx), image.ratio * (dy < 0 ? a.y : vp.height - a.y))
      points = [
        a,
        { x: a.x + Math.sign(dx) * width, y: a.y + ((dy < 0 ? -1 : 1) * width) / image.ratio },
      ]
    }
    if (tool === 'pen') {
      const prev = path.current.at(-1)!
      if (Math.hypot(p.x - prev.x, p.y - prev.y) > 0.4 && path.current.length < 12000)
        path.current.push(p)
      points = path.current
    }
    return { ...brush, kind: tool, points, image }
  }
  return (
    <div
      ref={layer}
      className={'editorLayer ' + tool}
      onClick={(e) => {
        if (tool === 'text' && !draft) {
          const p = where(e)
          const block = {
            ids: [],
            text: '',
            width: 80,
            size: 16,
            color: '#182337',
            bold: false,
            angle: 0,
            x: Math.min(p.x, vp.width - 44),
            y: Math.min(p.y + 14, vp.height - 5),
          }
          return setDraft({ block, original: block })
        }
      }}
      onPointerDown={(e) => {
        if (draft || tool === 'edit' || tool === 'text' || e.button !== 0 || !e.isPrimary) return
        e.preventDefault()
        path.current = [where(e)]
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (path.current.length && e.isPrimary) preview(shape(where(e)))
      }}
      onPointerCancel={() => {
        path.current = []
        preview(undefined)
      }}
      onPointerUp={(e) => {
        if (!path.current.length || !e.isPrimary) return
        const d = shape(where(e))
        path.current = []
        preview(undefined)
        if (!d) return
        const { w, h } = boxOf(d.points)
        if (
          d.kind === 'pen'
            ? d.points.length > 1
            : ['line', 'arrow'].includes(d.kind)
              ? w + h > 1
              : w > 1 && h > 1
        )
          apply(d)
        else if (d.kind === 'image' && image) {
          const a = d.points[0],
            width = Math.min(vp.width * 0.3, vp.height * 0.3 * image.ratio)
          const x = Math.min(a.x, vp.width - width),
            y = Math.min(a.y, vp.height - width / image.ratio)
          apply({
            ...d,
            points: [
              { x, y },
              { x: x + width, y: y + width / image.ratio },
            ],
          })
        }
      }}
    >
      {tool === 'edit' && !draft && <TextTargets blocks={blocks} scale={scale} setDraft={setDraft} />}
      {drawing && <Preview d={drawing} vp={vp} imageUrl={imageUrl} />}
      {draft && <Input {...props} draft={draft} scale={scale} />}
    </div>
  )
}
