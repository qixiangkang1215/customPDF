import { tr } from './i18n'
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PDFDocument } from 'pdf-lib'
import { zipSync, strToU8 } from 'fflate'

GlobalWorkerOptions.workerSrc = worker
export type Bytes = Uint8Array<ArrayBuffer>
export type Doc = { name: string; data: Bytes; pdf: PDFDocumentProxy; close: () => void }
export const stem = (s: string) => s.replace(/\.pdf$/i, '')
export const size = (n: number) =>
  n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
export const encode = (s: string) => strToU8(s) as Bytes
export const errorText = (e: unknown) => (e instanceof Error ? e.message : tr('操作失败，请重试'))
export async function parse(name: string, data: Bytes): Promise<Doc> {
  const base = new URL(
    import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdf-assets/',
    location.href,
  ).href
  const task = getDocument({
    data: data.slice(),
    cMapUrl: base + 'cmaps/',
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
    useWorkerFetch: true,
  })
  try {
    const pdf = await task.promise
    if (!pdf.numPages) throw Error()
    await pdf.getPage(1)
    return {
      name,
      data,
      pdf,
      close: () => {
        void task.destroy()
      },
    }
  } catch (e) {
    void task.destroy()
    throw Error(
      e instanceof Error && e.name === 'PasswordException'
        ? tr('文档已加密，请先用有权限的阅读器解除密码保护。')
        : tr('无法读取 PDF，请检查文件是否完整。'),
    )
  }
}

export async function readPage(doc: Doc, n: number) {
  const page = await doc.pdf.getPage(n)
  const content = await page.getTextContent()
  let text = ''
  for (const item of content.items) {
    if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '')
  }
  return text.trim()
}
export function pagesIn(range: string, max: number) {
  if (!range.trim()) return Array.from({ length: max }, (_, i) => i + 1)
  const pages = new Set<number>()
  for (const part of range.split(/[,，]/)) {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part)
    const a = Number(match?.[1]),
      b = Number(match?.[2] ?? a)
    if (!match || a < 1 || a > b || b > max)
      throw Error(tr('请输入 1 到 {0} 之间的页码或范围，例如 1, 3-5', max))
    for (let i = a; i <= b; i++) pages.add(i)
  }
  return [...pages]
}
export async function raster(doc: Doc, n: number, scale: number, signal?: AbortSignal) {
  const page = await doc.pdf.getPage(n)
  signal?.throwIfAborted()
  const bounds = page.getViewport({ scale: 1 })
  const vp = page.getViewport({
    scale: Math.min(
      scale,
      8192 / Math.max(bounds.width, bounds.height),
      Math.sqrt(24000000 / bounds.width / bounds.height),
    ),
  })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(vp.width)
  canvas.height = Math.ceil(vp.height)
  const task = page.render({ canvas, viewport: vp })
  const cancel = () => task.cancel()
  signal?.addEventListener('abort', cancel)
  try {
    await task.promise
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
  return canvas
}
async function imageData(canvas: HTMLCanvasElement, mime = 'image/png') {
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, mime, 0.93))
  if (!blob) throw Error(tr('图片生成失败，请降低分辨率'))
  return new Uint8Array(await blob.arrayBuffer())
}
async function subset(src: PDFDocument, pages: number[]) {
  const out = await PDFDocument.create()
  for (const p of await out.copyPages(
    src,
    pages.map((n) => n - 1),
  ))
    out.addPage(p)
  return new Uint8Array(await out.save())
}
export async function merge(docs: Doc[]) {
  const out = await PDFDocument.create()
  for (const d of docs) {
    const src = await PDFDocument.load(d.data)
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p)
  }
  return new Uint8Array(await out.save())
}
export async function convert(
  doc: Doc,
  format: string,
  range: string,
  scale: number,
  progress: (msg: string) => void,
) {
  const pages = pagesIn(range, doc.pdf.numPages)
  const name = stem(doc.name)
  if (format === 'pdf')
    return { name: name + tr('-提取.pdf'), bytes: await subset(await PDFDocument.load(doc.data), pages) }
  const src = format === 'split' ? await PDFDocument.load(doc.data) : null
  const files: Record<string, Bytes> = {}
  const texts = []
  let total = 0
  for (const n of pages) {
    progress(tr('正在处理第 {0} 页…', n))
    if (format === 'txt' || format === 'json') {
      texts.push({ page: n, text: await readPage(doc, n) })
      continue
    }
    const bytes = src
      ? await subset(src, [n])
      : await imageData(await raster(doc, n, scale), format === 'jpg' ? 'image/jpeg' : 'image/png')
    const filename = name + '-' + String(n).padStart(3, '0') + '.' + (src ? 'pdf' : format)
    if (pages.length === 1) return { name: filename, bytes }
    total += bytes.byteLength
    if (total > 350 * 1024 * 1024) throw Error(tr('导出结果较大，请分段导出或降低分辨率'))
    files[filename] = bytes
  }
  if (texts.length) {
    const str =
      format === 'txt'
        ? texts.map((p) => tr('第 {0} 页', p.page) + '\n' + p.text).join('\n\n')
        : JSON.stringify({ name: doc.name, pages: texts }, null, 2)
    return { name: name + '.' + format, bytes: encode(str) }
  }
  return { name: name + '.zip', bytes: new Uint8Array(zipSync(files, { level: 0 })) }
}

async function thumbnailPixels(d: Doc, n: number) {
  const page = await d.pdf.getPage(n)
  const vp = page.getViewport({ scale: 1 })
  const c = await raster(d, n, 480 / Math.max(vp.width, vp.height))
  return {
    width: vp.width,
    height: vp.height,
    data: c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data,
  }
}
export async function compare(a: Doc, b: Doc, onStep: (n: number) => void, signal: AbortSignal) {
  const changed: number[] = []
  for (let n = 1; n <= Math.max(a.pdf.numPages, b.pdf.numPages); n++) {
    signal.throwIfAborted()
    onStep(n)
    if (n > a.pdf.numPages || n > b.pdf.numPages || (await readPage(a, n)) !== (await readPage(b, n))) {
      changed.push(n)
      continue
    }
    const [x, y] = await Promise.all([thumbnailPixels(a, n), thumbnailPixels(b, n)])
    if (
      x.width !== y.width ||
      x.height !== y.height ||
      x.data.length !== y.data.length ||
      x.data.some((v, i) => Math.abs(v - y.data[i]) > 10)
    )
      changed.push(n)
  }
  return changed
}
