import { tr } from './i18n'
import fontkit from '@pdf-lib/fontkit'
import { degrees, PDFArray, type PDFDocument, type PDFFont } from 'pdf-lib'
import type { Placement } from './pagination'
import type { PageViewport } from 'pdfjs-dist'
import regular from '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url'
import boldUrl from '@expo-google-fonts/noto-sans-sc/700Bold/NotoSansSC_700Bold.ttf?url'
import { ink, textArea, type TextBlock } from './editing'
import { isCjk } from './fontStyle'
const fonts = new Map<string, Uint8Array>()
// The bundled SC TTFs use byte offsets. Fontkit switches to two-byte offsets
// for small subsets, so pad each glyph before subsetting or odd offsets round down.
// This in-memory buffer is only read by fontkit, which builds new table checksums.
function alignGlyphs(source: Uint8Array) {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength)
  const tables = new Map<string, number>()
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 12 + 16 * i
    tables.set(String.fromCharCode(...source.subarray(record, record + 4)), record)
  }
  const loc = tables.get('loca')!,
    glyph = tables.get('glyf')!
  const index = view.getUint32(loc + 8),
    base = view.getUint32(glyph + 8)
  const count = view.getUint32(loc + 12) / 4 - 1
  if (
    view.getUint16(view.getUint32(tables.get('head')! + 8) + 50) !== 1 ||
    base + view.getUint32(glyph + 12) < source.length - 3 ||
    index >= base
  )
    throw Error(tr('内置字体格式不匹配'))
  const out = new Uint8Array(source.length + count)
  out.set(source.subarray(0, base))
  const dest = new DataView(out.buffer)
  let offset = 0
  for (let i = 0; i < count; i++) {
    const a = view.getUint32(index + 4 * i),
      b = view.getUint32(index + 4 * i + 4)
    out.set(source.subarray(base + a, base + b), base + offset)
    offset += b - a
    offset += offset % 2
    dest.setUint32(index + 4 * i + 4, offset)
  }
  dest.setUint32(glyph + 12, offset)
  return out.subarray(0, base + offset)
}
function localFace(data: Uint8Array, family: string, bold: boolean) {
  // The Windows Song and YaHei files are collections, not individual TTFs.
  const postscript =
    family === 'SimSun'
      ? 'SimSun'
      : family === 'Microsoft YaHei'
        ? 'MicrosoftYaHei' + (bold ? '-Bold' : '')
        : undefined
  const face = fontkit.create(data, postscript)
  const rights = (face as unknown as { 'OS/2'?: { fsType?: Record<string, boolean> } })['OS/2']?.fsType
  if (!rights || rights.noEmbedding || rights.noSubsetting || rights.bitmapOnly || rights.viewOnly)
    return
  return face
}

async function loadFace(family: string | undefined, bold: boolean, italic: boolean) {
  if (family && window.desktop?.font) {
    const key = JSON.stringify([family, bold, italic])
    try {
      const data = fonts.get(key) ?? (await window.desktop.font(family, bold, italic))
      if (data) {
        const face = localFace(data, family, bold)
        if (face) {
          if (fonts.size >= 6 && !fonts.has(key)) fonts.delete(fonts.keys().next().value!)
          fonts.set(key, data)
          return { data, face }
        }
      }
    } catch {
      // A missing or unsupported system font must not prevent editing.
    }
  }
  const url = bold ? boldUrl : regular
  let data = fonts.get(url)
  if (!data) {
    data = alignGlyphs(new Uint8Array(await (await fetch(url)).arrayBuffer()))
    fonts.set(url, data)
  }
  return { data, face: fontkit.create(data) }
}

async function textRuns(out: PDFDocument, b: TextBlock) {
  const faces = new Map<string | undefined, Awaited<ReturnType<typeof loadFace>>>()
  const embedded = new Map<string | undefined, PDFFont>()
  for (const family of new Set([b.latin, b.cjk].filter(Boolean))) {
    faces.set(family, await loadFace(family, b.bold, !!b.italic && family === b.latin))
  }
  const result: { font: PDFFont; text: string }[][] = []
  for (const line of b.text.split('\n')) {
    const runs: { font: PDFFont; text: string }[] = []
    for (const ch of line) {
      const code = ch.codePointAt(0)!
      let family = isCjk(ch) ? (b.cjk ?? b.latin) : (b.latin ?? b.cjk)
      if (!faces.get(family)?.face.hasGlyphForCodePoint(code)) {
        family = undefined
        if (!faces.has(family)) faces.set(family, await loadFace(undefined, b.bold, false))
      }
      const { data, face } = faces.get(family)!
      if (!face.hasGlyphForCodePoint(code))
        throw Error(tr('当前字体不支持字符「{0}」，请更换字符。', ch))
      let font = embedded.get(family)
      if (!font) {
        out.registerFontkit({ create: () => face })
        font = await out.embedFont(data, { subset: true, features: { liga: false } })
        embedded.set(family, font)
      }
      const last = runs.at(-1)
      if (last?.font === font) last.text += ch
      else runs.push({ font, text: ch })
    }
    result.push(runs)
  }
  return result
}

// Keep mixed-script column positions when replacing digits or full-width Han
// characters. Insertions, deletions and font size changes need fresh advances.
function equivalentWidths(a: string, b: string) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    if (isCjk(a[i]) && isCjk(b[i])) continue
    if (!/\d/.test(a[i]) || !/\d/.test(b[i])) return false
  }
  return true
}

export async function writeText(
  out: PDFDocument,
  n: number,
  vp: PageViewport,
  b: TextBlock,
  placements: Placement[],
  original: TextBlock,
) {
  const rad = (b.angle * Math.PI) / 180
  const { available } = textArea(b, vp)
  const lines = await textRuns(out, b)
  const positions =
    lines.length === 1 &&
    original.size === b.size &&
    original.bold === b.bold &&
    equivalentWidths(original.text, b.text)
      ? original.advances
      : undefined
  const continuations = new Set<number>()
  for (const [i, line] of lines.entries()) {
    if (!line.some((run) => run.text.trim())) continue
    const { offset: distance, page: pageIndex } = placements[i]
    const page = out.getPage(n - 1 + pageIndex)
    if (pageIndex > 0) continuations.add(pageIndex)
    let advance = 0
    let index = 0
    for (const { font, text } of line) {
      const leading = text.length - text.trimStart().length
      const start = positions?.get(index + leading)
      if (start !== undefined) advance = start - font.widthOfTextAtSize(text.slice(0, leading), b.size)
      else advance = positions?.get(index) ?? advance
      index += text.length
      const [x, y] = vp.convertToPdfPoint(
        b.x - Math.sin(rad) * distance + Math.cos(rad) * advance,
        b.y + Math.cos(rad) * distance + Math.sin(rad) * advance,
      )
      advance += font.widthOfTextAtSize(text, b.size)
      if (advance > available + 1) throw Error(tr('此处行宽不足，请移动文字或减小字号。'))
      page.drawText(text, {
        x,
        y,
        font,
        size: b.size / vp.userUnit,
        color: ink(b.color),
        opacity: b.opacity === 1 ? undefined : b.opacity,
        rotate: degrees(vp.rotation - b.angle),
      })
    }
  }
  // On a continuation the inserted text always precedes the carried objects.
  // Match the PDF stream order to the visible reading order for copy and export.
  for (const index of continuations) {
    const streams = out.getPage(n - 1 + index).node.Contents()
    if (streams instanceof PDFArray && streams.size() > 1) {
      const last = streams.size() - 1
      const inserted = streams.get(last)
      streams.remove(last)
      streams.insert(0, inserted)
    }
  }
}
