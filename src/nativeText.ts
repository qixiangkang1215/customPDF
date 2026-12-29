import { tr } from './i18n'
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium'
import wasm from '@embedpdf/pdfium/pdfium.wasm?url'
import type { PageViewport } from 'pdfjs-dist'
import type { Bytes } from './pdf'
import { lineSpacing, textArea, type TextBlock } from './editing'
import { paginate, readingAxis, type PageItem, type PagePlan } from './pagination'
import { identifyFont, isCjk } from './fontStyle'

let engine: Promise<WrappedPdfiumModule> | undefined
async function initialize() {
  const p = await init({ wasmBinary: await (await fetch(wasm)).arrayBuffer() })
  p.PDFiumExt_Init()
  return p
}
// Never retain native pointers across operations. Object indices are valid only for the source snapshot.
async function withPage<T>(
  data: Bytes,
  n: number,
  fn: (pdf: WrappedPdfiumModule, doc: number, page: number) => T,
) {
  const p = await (engine ??= initialize())
  const m = p.pdfium
  const start = m._malloc(data.length)
  if (!start) throw Error(tr('打开文档时内存不足'))
  let handle = 0,
    page = 0
  try {
    m.HEAPU8.set(data, start)
    handle = p.FPDF_LoadMemDocument(start, data.length, '')
    if (handle) page = p.FPDF_LoadPage(handle, n - 1)
    if (!page) throw Error(tr('当前页面无法启用原文编辑'))
    return fn(p, handle, page)
  } finally {
    if (page) p.FPDF_ClosePage(page)
    if (handle) p.FPDF_CloseDocument(handle)
    m._free(start)
  }
}

function sameStyle(a: TextBlock, b: TextBlock) {
  return (
    a.color === b.color &&
    a.opacity === b.opacity &&
    a.bold === b.bold &&
    (!a.latin || !b.latin || (a.latin === b.latin && !!a.italic === !!b.italic)) &&
    (!a.cjk || !b.cjk || a.cjk === b.cjk)
  )
}
function mergeStyle(target: TextBlock, source: TextBlock) {
  target.latin ??= source.latin
  target.cjk ??= source.cjk
  target.italic ??= source.italic
}
function appendBlock(list: TextBlock[], b: TextBlock) {
  const prev = list.at(-1)
  // PDFs often split a line into separate glyphs or words. Join runs only on the same baseline.
  if (prev && prev.angle === b.angle && Math.abs(prev.size - b.size) < 0.25 && sameStyle(prev, b)) {
    const rad = (b.angle * Math.PI) / 180,
      dx = b.x - prev.x,
      dy = b.y - prev.y
    const distance = dx * Math.cos(rad) + dy * Math.sin(rad)
    const gap = distance - prev.width
    if (
      Math.abs(dx * Math.sin(rad) - dy * Math.cos(rad)) < b.size * 0.09 &&
      gap > -0.16 * b.size &&
      gap < 0.68 * b.size
    ) {
      const adjacentHan = isCjk(prev.text.slice(-1)) && isCjk(b.text[0])
      if (gap > b.size * 0.27 && !adjacentHan && !/\s$/.test(prev.text) && !/^\s/.test(b.text))
        prev.text += ' '
      // PDFium may synthesize a trailing space for the same gap already
      // encoded at the beginning of the next font run.
      if (prev.text.endsWith(' ') && b.text.startsWith(' ')) prev.text = prev.text.slice(0, -1)
      prev.advances ??= new Map()
      prev.advances.set(prev.text.length, distance)
      prev.text += b.text
      mergeStyle(prev, b)
      prev.width = distance + b.width
      prev.ids.push(...b.ids)
      return
    }
  }
  list.push(b)
}
// Content streams need not follow visual order. Measure nearby baselines in
// the same column before linking paragraphs, including indented first lines.
function measureSpacing(lines: TextBlock[], fonts: Map<number, number>) {
  for (const angle of new Set(lines.map((b) => b.angle))) {
    const rad = (angle * Math.PI) / 180,
      cos = Math.round(Math.cos(rad)),
      sin = Math.round(Math.sin(rad))
    const rows = lines
      .filter((b) => b.angle === angle)
      .map((b) => ({
        b,
        left: b.x * cos + b.y * sin,
        base: b.y * cos - b.x * sin,
      }))
      .sort((a, b) => a.base - b.base)
    for (const [i, row] of rows.entries()) {
      const { b, left, base } = row
      if (!b.size) continue
      const gaps: number[] = []
      const ownGaps: number[] = []
      const subset = fonts.get(b.ids[0])
      for (const direction of [-1, 1]) {
        let previous = base
        for (let j = i + direction; rows[j]; j += direction) {
          const other = rows[j]
          const gap = Math.abs(other.base - previous) / b.size
          if (gap > 3.005 || Math.abs(other.base - base) > 6.01 * b.size) break
          if (gap < 0.995 || Math.abs(other.b.size - b.size) > b.size * 0.06 || !sameStyle(b, other.b))
            continue
          const overlap =
            Math.min(left + b.width, other.left + other.b.width) - Math.max(left, other.left)
          if (
            Math.abs(other.left - left) > b.size * 3 &&
            overlap < Math.min(b.width, other.b.width) * 0.6
          )
            continue
          const ratio = Math.max(1, Math.min(3, gap))
          gaps.push(ratio)
          if (subset && fonts.get(other.b.ids[0]) === subset) ownGaps.push(ratio)
          previous = other.base
        }
      }
      if (!gaps.length) continue
      // A larger gap between paragraphs is not a line height. Prefer the
      // most common local interval, breaking ties in favor of the smaller one.
      // After export an edited paragraph has its own font subset. Its spacing
      // takes priority over text in the previous and following paragraphs.
      const samples = ownGaps.length ? ownGaps : gaps
      const cluster = samples
        .map((g) => samples.filter((v) => Math.abs(v - g) < 0.06))
        .sort((a, b) => b.length - a.length || a[0] - b[0])[0]
      b.spacing = cluster.reduce((sum, g) => sum + g, 0) / cluster.length
    }
  }
}

// Keep the individual hit boxes, but reopen adjacent lines of the same
// paragraph as one edit. A newly written paragraph shares one font subset.
function linkParagraphs(lines: TextBlock[], fonts: Map<number, number>, vp: PageViewport) {
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i]
    const rad = (first.angle * Math.PI) / 180,
      sin = Math.sin(rad),
      cos = Math.cos(rad)
    const width = textArea(first, vp).width
    const paragraph = { ...first, ids: [...first.ids], span: 0 }
    let last = i
    let intervals = 0
    for (let j = i + 1; j < lines.length; j++) {
      const prev = lines[j - 1],
        next = lines[j]
      if (
        first.angle !== next.angle ||
        !sameStyle(paragraph, next) ||
        Math.abs(first.size - next.size) > 0.05
      )
        break
      const dx = next.x - prev.x,
        dy = next.y - prev.y
      const gap = dy * cos - dx * sin
      if (!first.size || Math.abs(dx * cos + dy * sin) > 1 || gap < first.size - 0.05) break
      const leading = first.size * lineSpacing(first)
      const steps = Math.round(gap / leading)
      const sameSubset = fonts.has(first.ids[0]) && fonts.get(first.ids[0]) === fonts.get(next.ids[0])
      const written = sameSubset && steps >= 1 && steps <= 2000 && Math.abs(gap - steps * leading) < 0.15
      const full = prev.width >= width - first.size * 2
      if (!written && (!full || (gap > first.size * 2 && Math.abs(gap - leading) > first.size * 0.06)))
        break
      const separator =
        written && (steps > 1 || !full)
          ? '\n'.repeat(steps)
          : /[a-z0-9]$/i.test(prev.text) && /^[a-z0-9]/i.test(next.text)
            ? ' '
            : ''
      next.paragraphOffset = paragraph.text.length + separator.length
      paragraph.text += separator + next.text
      mergeStyle(paragraph, next)
      paragraph.span += gap
      intervals += written ? steps : 1
      paragraph.width = Math.max(paragraph.width, next.width)
      paragraph.ids.push(...next.ids)
      last = j
    }
    if (last === i) continue
    paragraph.spacing = paragraph.span / (intervals * first.size)
    for (let k = i; k <= last; k++) lines[k].paragraph = paragraph
    i = last
  }
}

export function inspectText(data: Bytes, n: number, vp: PageViewport) {
  return withPage(data, n, (p, _doc, page) => {
    const m = p.pdfium
    const list: TextBlock[] = []
    const fonts = new Map<number, number>()
    const tp = p.FPDFText_LoadPage(page)
    if (!tp) return list
    const cap = 32768
    const ptr = m._malloc(cap)
    const at = ptr / 4
    const count = p.FPDFPage_CountObjects(page)
    try {
      if (!ptr) throw Error(tr('无法读取页面文字'))
      for (let i = 0; i < count; i++) {
        const obj = p.FPDFPage_GetObject(page, i)
        if (p.FPDFPageObj_GetType(obj) !== 1 || p.FPDFTextObj_GetTextRenderMode(obj) === 3) continue
        const len = p.FPDFTextObj_GetText(obj, tp, ptr, cap)
        if (len <= 2 || len > cap) continue
        const text = new TextDecoder('utf-16le')
          .decode(m.HEAPU8.subarray(ptr, ptr + len - 2))
          .replace(/[\r\n]/g, '')
        if (!text.trim() || text.includes('\uFFFD')) continue
        if (
          !p.FPDFPageObj_GetMatrix(obj, ptr) ||
          !p.FPDFPageObj_GetBounds(obj, ptr + 24, ptr + 28, ptr + 32, ptr + 36) ||
          !p.FPDFTextObj_GetFontSize(obj, ptr + 40)
        )
          continue
        const [a, b, c, d, e, f, left, bottom, right, top, fs] = m.HEAPF32.slice(at, at + 11)
        const size = fs * Math.hypot(c, d) * vp.userUnit
        const [x, y] = vp.convertToViewportPoint(e, f)
        const [tx, ty] = vp.convertToViewportPoint(e + a, f + b)
        const angle = (Math.atan2(ty - y, tx - x) * 180) / Math.PI
        if (
          !(size > 0 && size < 1000) ||
          Math.abs(angle / 90 - Math.round(angle / 90)) > 0.005 ||
          a * d - b * c <= 0
        )
          continue
        const width = (Math.abs(a) > Math.abs(b) ? right - left : top - bottom) * vp.userUnit
        if (!width || x < -size || x > vp.width + size || y < -size || y > vp.height + size) continue
        const font = p.FPDFTextObj_GetFont(obj)
        const length = p.FPDFFont_GetBaseFontName(font, ptr, cap)
        const name = length && length < cap ? m.UTF8ToString(ptr, length) : ''
        if (/NotoSansSC|-\d{3,}$/i.test(name)) fonts.set(i, font)
        const style = identifyFont(name, p.FPDFFont_GetFlags(font), text)
        const bold = p.FPDFFont_GetWeight(font) >= 600 || /bold|black|heavy/i.test(name)
        const mode = p.FPDFTextObj_GetTextRenderMode(obj)
        const getColor =
          mode === 1 || mode === 5 ? p.FPDFPageObj_GetStrokeColor : p.FPDFPageObj_GetFillColor
        const hasColor = getColor(obj, ptr, ptr + 4, ptr + 8, ptr + 12)
        const color = hasColor
          ? '#' +
            Array.from(m.HEAPU32.slice(at, at + 3), (v) => v.toString(16).padStart(2, '0')).join('')
          : '#000000'
        appendBlock(list, {
          ...style,
          opacity: hasColor ? m.HEAPU32[at + 3] / 255 : 1,
          ids: [i],
          text,
          x,
          y,
          width,
          size: Math.round(size * 100) / 100,
          angle: 90 * Math.round(angle / 90),
          color,
          bold,
        })
      }
      measureSpacing(list, fonts)
      linkParagraphs(list, fonts, vp)
      return list
    } finally {
      m._free(ptr)
      p.FPDFText_ClosePage(tp)
    }
  })
}

function measureObjects(p: WrappedPdfiumModule, page: number, vp: PageViewport, original: TextBlock) {
  const items: PageItem[] = []
  if (!original.ids.length) return items
  const { at } = readingAxis(vp, original.angle)
  const selected = new Set(original.ids)
  const m = p.pdfium,
    ptr = m._malloc(16)
  if (!ptr) throw Error(tr('无法计算页面排版'))
  try {
    const count = p.FPDFPage_CountObjects(page)
    for (let i = 0; i < count; i++) {
      if (selected.has(i)) continue
      const obj = p.FPDFPage_GetObject(page, i)
      if (!p.FPDFPageObj_GetBounds(obj, ptr, ptr + 4, ptr + 8, ptr + 12)) continue
      const [l, b, r, t] = m.HEAPF32.subarray(ptr / 4, ptr / 4 + 4)
      const [x1, y1] = vp.convertToViewportPoint(l, b),
        [x2, y2] = vp.convertToViewportPoint(r, t)
      const a = at(x1, y1),
        z = at(x2, y2)
      items.push({ index: i, top: Math.min(a, z), bottom: Math.max(a, z) })
    }
  } finally {
    m._free(ptr)
  }
  return items
}

function applyPlan(
  p: WrappedPdfiumModule,
  page: number,
  vp: PageViewport,
  original: TextBlock,
  plan: PagePlan,
  which: number,
) {
  const count = p.FPDFPage_CountObjects(page)
  const selected = new Set(original.ids)
  const rad = (original.angle * Math.PI) / 180
  const [x, y] = vp.convertToPdfPoint(0, 0)
  const [x1, y1] = vp.convertToPdfPoint(-Math.sin(rad), Math.cos(rad))
  for (let i = count - 1; i >= 0; i--) {
    const move = plan.objects.get(i)
    const obj = p.FPDFPage_GetObject(page, i)
    if (selected.has(i) && p.FPDFPageObj_GetType(obj) !== 1)
      throw Error(tr('原文位置已变化，请重新选择'))
    if (selected.has(i) || (move?.page ?? 0) !== which) {
      if (!p.FPDFPage_RemoveObject(page, obj)) throw Error(tr('无法重新排列页面内容。'))
      p.FPDFPageObj_Destroy(obj)
    } else if (move?.offset) {
      const dx = (x1 - x) * move.offset,
        dy = (y1 - y) * move.offset
      p.FPDFPageObj_Transform(obj, 1, 0, 0, 1, dx, dy)
      p.FPDFPageObj_TransformClipPath(obj, 1, 0, 0, 1, dx, dy)
    }
  }
  if (!p.FPDFPage_GenerateContent(page)) throw Error(tr('无法重新生成此页'))
}

// Import the page with its resource dictionaries before pruning. Moving a bare
// PDFium object to a blank page can lose references to its fonts or graphics state.
function insertFollowing(
  p: WrappedPdfiumModule,
  handle: number,
  page: number,
  n: number,
  vp: PageViewport,
  original: TextBlock,
  plan: PagePlan,
) {
  const destinations = [...new Set(Array.from(plan.objects.values(), (m) => m.page))]
    .filter(Boolean)
    .sort((a, b) => a - b)
  if (!destinations.length) return
  const template = p.FPDF_CreateNewDocument()
  if (!template) throw Error(tr('无法准备续页。'))
  try {
    if (!p.FPDF_ImportPages(template, handle, String(n), 0)) throw Error(tr('无法复制页面资源。'))
    for (const [i, which] of destinations.entries()) {
      if (!p.FPDF_ImportPages(handle, template, '1', n + i)) throw Error(tr('无法插入续页。'))
      const fresh = p.FPDF_LoadPage(handle, n + i)
      if (!fresh) throw Error(tr('无法读取续页。'))
      try {
        if (p.FPDFPage_CountObjects(fresh) !== p.FPDFPage_CountObjects(page))
          throw Error(tr('续页内容不一致，已保留原稿。'))
        applyPlan(p, fresh, vp, original, plan, which)
      } finally {
        p.FPDF_ClosePage(fresh)
      }
    }
  } finally {
    p.FPDF_CloseDocument(template)
  }
}

export function prepareParagraph(
  data: Bytes,
  n: number,
  vp: PageViewport,
  original: TextBlock,
  block: TextBlock,
  lineCount: number,
  preview = false,
) {
  return withPage(data, n, (p, handle, page) => {
    const m = p.pdfium
    const items = measureObjects(p, page, vp, original)
    const plan = paginate(vp, original, block, lineCount, items)
    if (!original.ids.length) return { data, plan }
    if (plan.added && !preview) insertFollowing(p, handle, page, n, vp, original, plan)
    applyPlan(p, page, vp, original, plan, 0)
    const writer = p.PDFiumExt_OpenFileWriter()
    let dest = 0
    try {
      if (!p.PDFiumExt_SaveAsCopy(handle, writer)) throw Error(tr('无法写入文档副本'))
      const bytes = p.PDFiumExt_GetFileWriterSize(writer)
      dest = m._malloc(bytes)
      if (!dest || !bytes || p.PDFiumExt_GetFileWriterData(writer, dest, bytes) !== bytes)
        throw Error(tr('写入 PDF 失败'))
      return { data: new Uint8Array(m.HEAPU8.slice(dest, dest + bytes)), plan }
    } finally {
      if (dest) m._free(dest)
      p.PDFiumExt_CloseFileWriter(writer)
    }
  })
}
