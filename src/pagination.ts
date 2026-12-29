import { tr } from './i18n'
import type { PageViewport } from 'pdfjs-dist'
import { lineSpacing, type TextBlock } from './editing'

export type PageItem = { index: number; top: number; bottom: number }
export type Placement = { page: number; offset: number }
export type PagePlan = {
  lines: Placement[]
  objects: Map<number, Placement>
  added: number
}

export function readingAxis(vp: PageViewport, angle: number) {
  return {
    extent: Math.abs(angle) === 90 ? vp.width : vp.height,
    at: (x: number, y: number) =>
      angle === 90 ? vp.width - x : angle === -90 ? x : Math.abs(angle) === 180 ? vp.height - y : y,
  }
}

// Coordinates along the direction of line advance, independent of page rotation.
// Page 0 is the edited page. Positive page numbers are inserted immediately after it.
export function paginate(
  vp: PageViewport,
  original: TextBlock,
  block: TextBlock,
  lineCount: number,
  items: PageItem[],
): PagePlan {
  const { extent, at } = readingAxis(vp, block.angle)
  const start = at(block.x, block.y)
  const previousEnd = at(original.x, original.y) + (original.span ?? 0)
  const cut = previousEnd + original.size * 0.24
  const leading = block.size * lineSpacing(block)
  const margin = Math.min(56, extent * 0.07)
  let bottom = extent
  let end = cut
  const body: PageItem[] = []
  for (const item of items.sort((a, b) => a.top - b.top)) {
    if (item.top < cut || item.top >= extent) continue
    if (item.top >= extent * 0.89 && item.top - end > 24) {
      bottom = item.top - 8
      break
    }
    body.push(item)
    end = Math.max(end, item.bottom)
  }
  const plan: PagePlan = { lines: [], objects: new Map(), added: 0 }
  const nextPage = () => {
    plan.added++
    bottom = extent - margin
  }
  let baseline = start
  for (let i = 0; i < lineCount; i++) {
    if (i) baseline += leading
    // Keep an existing first line in place even when editing a footer.
    if (baseline + block.size * 0.24 > bottom && (i > 0 || !original.ids.length)) {
      nextPage()
      baseline = margin + block.size
      if (baseline + block.size * 0.24 > bottom) throw Error(tr('单行文字高于页面，请减小字号。'))
    }
    plan.lines.push({ page: plan.added, offset: baseline - start })
  }

  // Group overlapping objects (a text line, an illustration and its labels),
  // then keep closely spaced rows together when the group fits on a fresh page.
  const groups: { top: number; bottom: number; items: PageItem[] }[] = []
  for (const item of body) {
    const group = groups.at(-1)
    if (
      group &&
      (item.top < group.bottom + 0.5 ||
        (item.top - group.bottom < 19 && item.bottom - group.top < extent * 0.35))
    ) {
      group.items.push(item)
      group.bottom = Math.max(group.bottom, item.bottom)
    } else groups.push({ top: item.top, bottom: item.bottom, items: [item] })
  }
  let offset = baseline - start - (original.span ?? 0)
  if (Math.abs(offset) < 0.05) offset = 0
  for (const group of groups) {
    if (group.bottom + offset > bottom + 0.5 && (offset > 0 || plan.added > 0)) {
      nextPage()
      const height = group.bottom - group.top
      if (height > extent + 0.5) throw Error(tr('有跨越整页的图形，无法在新页中完整放置。'))
      offset = Math.min(margin, Math.max(0, (extent - height) / 2)) - group.top
    }
    for (const item of group.items) plan.objects.set(item.index, { page: plan.added, offset })
  }
  return plan
}
