import { tr } from './i18n'
import {
  PDFDocument,
  PDFName,
  degrees,
  rgb,
  moveTo,
  lineTo,
  setLineWidth,
  setStrokingColor,
  stroke,
  pushGraphicsState,
  popGraphicsState,
  setLineCap,
  LineCapStyle,
  setLineJoin,
  LineJoinStyle,
} from 'pdf-lib'
import type { PageViewport } from 'pdfjs-dist'
import type { Bytes, Doc } from './pdf'
import type { PagePlan } from './pagination'
import type { FontStyle } from './fontStyle'

export type Point = { x: number; y: number }
export type TextBlock = Point &
  FontStyle & {
    ids: number[]
    text: string
    width: number
    size: number
    color: string
    bold: boolean
    angle: number
    // Distance from first to last baseline in the original paragraph.
    span?: number
    // Baseline distance in em, independent of page zoom and rotation.
    spacing?: number
    // UTF-16 offsets of original PDF text objects and their baseline distances.
    advances?: Map<number, number>
    paragraph?: TextBlock
    paragraphOffset?: number
  }
export const defaultSpacing = 1.42
export function lineSpacing(block: TextBlock) {
  return block.spacing ?? defaultSpacing
}
export function paragraphLines(text: string) {
  return text.trimEnd().split('\n').length
}
// Measure available space along the writing direction and perpendicular to it.
export function textArea(b: TextBlock, vp: PageViewport) {
  const { x, y, angle } = b
  const [span, offset, depth] =
    angle === 90
      ? [vp.height, y, x]
      : angle === -90
        ? [vp.height, vp.height - y, vp.width - x]
        : Math.abs(angle) === 180
          ? [vp.width, vp.width - x, y]
          : [vp.width, x, vp.height - y]
  const available = span - offset
  const margin = Math.max(0, Math.min(span * 0.1, offset, available * 0.15, available - b.width - 4))
  return { width: Math.max(1, available - margin - 1), depth, available }
}
export type ImageFile = { data: Bytes; ratio: number; name: string }
export type Brush = { color: string; weight: number }
export type Shape = 'pen' | 'mark' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'image'
export type Drawing = Brush & { kind: Shape; points: Point[]; image?: ImageFile }
export type Edit =
  | 'rotate'
  | 'remove'
  | 'prev'
  | 'next'
  | 'duplicate'
  | 'blank'
  | Drawing
  | { kind: 'text'; block: TextBlock; original: TextBlock }
export function boxOf(points: Point[]) {
  const a = points[0],
    b = points.at(-1)!
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
}
export function arrowHead(points: Point[], weight: number) {
  const a = points[0],
    b = points.at(-1)!
  const angle = Math.atan2(a.y - b.y, a.x - b.x)
  const len = Math.min(Math.hypot(a.x - b.x, a.y - b.y) * 0.55, 8 + weight * 2.5)
  return [-0.48, 0.48].map((delta) => ({
    x: b.x + len * Math.cos(angle + delta),
    y: b.y + len * Math.sin(angle + delta),
  }))
}
export function ink(hex: string) {
  return rgb(
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5), 16) / 255,
  )
}
async function draw(out: PDFDocument, n: number, vp: PageViewport, d: Drawing) {
  const page = out.getPage(n - 1),
    u = vp.userUnit,
    rotate = degrees(vp.rotation)
  const { x, y, w, h } = boxOf(d.points)
  const [px, py] = vp.convertToPdfPoint(x, y + h)
  const area = { x: px, y: py, width: w / u, height: h / u, rotate }
  const color = ink(d.color),
    thickness = d.weight / u
  const sideways = vp.rotation % 180 !== 0
  if (d.kind === 'image' && d.image) {
    const image = await out.embedPng(d.image.data)
    page.drawImage(image, area)
  } else if (d.kind === 'mark') {
    page.drawRectangle({ ...area, color, opacity: 0.37 })
  } else if (d.kind === 'rect') {
    page.drawRectangle({ ...area, borderColor: color, borderWidth: thickness })
  } else if (d.kind === 'ellipse') {
    const [cx, cy] = vp.convertToPdfPoint(x + w / 2, y + h / 2)
    page.drawEllipse({
      x: cx,
      y: cy,
      xScale: (sideways ? h : w) / 2 / u,
      yScale: (sideways ? w : h) / 2 / u,
      borderColor: color,
      borderWidth: thickness,
    })
  } else {
    const point = (p: Point) => vp.convertToPdfPoint(p.x, p.y) as [number, number]
    const path = d.points.map((p, i) => (i ? lineTo(...point(p)) : moveTo(...point(p))))
    if (d.kind === 'arrow') {
      for (const end of arrowHead(d.points, d.weight)) {
        path.push(moveTo(...point(d.points.at(-1)!)), lineTo(...point(end)))
      }
    }
    page.pushOperators(
      pushGraphicsState(),
      setStrokingColor(color),
      setLineWidth(thickness),
      setLineCap(LineCapStyle.Round),
      setLineJoin(LineJoinStyle.Round),
      ...path,
      stroke(),
      popGraphicsState(),
    )
  }
}
export async function edit(doc: Doc, n: number, action: Edit) {
  const vp = (await doc.pdf.getPage(n)).getViewport({ scale: 1 })
  let data = doc.data
  let plan: PagePlan | undefined
  if (typeof action === 'object' && action.kind === 'text') {
    const { original, block } = action
    const result = await (
      await import('./nativeText')
    ).prepareParagraph(doc.data, n, vp, original, block, paragraphLines(block.text))
    data = result.data
    plan = result.plan
  }
  const out = await PDFDocument.load(data)
  const page = out.getPage(n - 1)
  if (action === 'rotate') page.setRotation(degrees((page.getRotation().angle + 90) % 360))
  else if (action === 'duplicate') {
    const [copy] = await out.copyPages(out, [n - 1])
    out.insertPage(n, copy)
  } else if (action === 'blank') {
    out.insertPage(n, [vp.width, vp.height])
  } else if (typeof action === 'string') {
    out.removePage(n - 1)
    if (action !== 'remove') out.insertPage(action === 'prev' ? n - 2 : n, page)
  } else if (action.kind === 'text') {
    if (!plan) throw Error(tr('无法计算文字分页。'))
    const carried = new Set(Array.from(plan.objects.values(), (placement) => placement.page))
    for (let i = 1; i <= plan.added; i++) {
      const index = n - 1 + i
      const target = carried.has(i)
        ? out.getPage(index)
        : out.insertPage(index, [page.getWidth(), page.getHeight()])
      // Continuations share page geometry, but not the original interactive controls.
      target.node.delete(PDFName.of('Annots'))
      for (const key of ['MediaBox', 'CropBox', 'Rotate', 'UserUnit']) {
        const name = PDFName.of(key)
        const attr = page.node.getInheritableAttribute(name)
        if (attr) target.node.set(name, attr)
      }
    }
    if (action.block.text.trim())
      await (await import('./typeface')).writeText(out, n, vp, action.block, plan.lines, action.original)
  } else await draw(out, n, vp, action)
  return new Uint8Array(await out.save())
}
