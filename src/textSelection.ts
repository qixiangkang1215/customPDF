import type { Point, TextBlock } from './editing'
import { inputFamily } from './fontStyle'

export type TextRange = { start: number; end: number; direction: 'forward' | 'backward' }
type Line = { block: TextBlock; left: number; top: number; right: number }
type Caret = { offset: number; x: number }

// DOM selection indices are UTF-16 offsets. Never split an emoji or a combining sequence.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
function stops(block: TextBlock) {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font =
    (block.italic ? 'italic ' : '') + (block.bold ? 'bold ' : '') + '100px ' + inputFamily(block)
  const points: Caret[] = [{ offset: 0, x: 0 }]
  let anchor = 0,
    width = 0
  // Scale measured advances to the actual PDF run bounds, even with a substituted font.
  for (const { segment, index } of graphemes.segment(block.text)) {
    width += ctx.measureText(segment).width
    const offset = index + segment.length
    points.push({ offset, x: width })
    const bound = offset === block.text.length ? block.width : block.advances?.get(offset)
    if (bound === undefined) continue
    const origin = points[anchor].x
    for (let i = anchor + 1; i < points.length; i++)
      points[i].x = origin + (bound - origin) * (width ? points[i].x / width : 1)
    anchor = points.length - 1
    width = 0
  }
  return points
}

export function beginTextSelection(blocks: TextBlock[], first: TextBlock, point: Point) {
  // Project into the reading direction so a rotated page behaves like an upright page.
  const angle = (first.angle * Math.PI) / 180,
    cos = Math.round(Math.cos(angle)),
    sin = Math.round(Math.sin(angle))
  const along = ({ x, y }: Point) => x * cos + y * sin
  const down = ({ x, y }: Point) => y * cos - x * sin
  const lines: Line[] = blocks
    .filter((b) => b.angle === first.angle)
    .map((block) => ({
      block,
      left: along(block),
      right: along(block) + block.width,
      top: down(block),
    }))
    .sort((a, b) => a.top - b.top || a.left - b.left)
  const rows: Line[][] = []
  for (const line of lines) {
    const row = rows.at(-1)
    if (row && line.top - row[0].top < Math.min(row[0].block.size, line.block.size) * 0.35)
      row.push(line)
    else rows.push([line])
  }
  // Keep adjacent font runs together, excluding separate columns on the same baseline.
  const startLeft = along(first),
    startRight = startLeft + first.width
  const column: Line[] = []
  for (const row of rows) {
    row.sort((a, b) => a.left - b.left)
    const runs: Line[][] = []
    for (const line of row) {
      const run = runs.at(-1)
      if (run && line.left - run.at(-1)!.right < line.block.size * 1.4) run.push(line)
      else runs.push([line])
    }
    const selected =
      runs.find((run) => run.some((l) => l.block === first)) ??
      runs
        .map((run) => ({
          run,
          overlap: Math.min(run.at(-1)!.right, startRight) - Math.max(run[0].left, startLeft),
        }))
        .sort((a, b) => b.overlap - a.overlap)
        .find((r) => r.overlap > -first.size)?.run
    if (selected) column.push(...selected)
  }
  const cache = new Map<TextBlock, Caret[]>()
  function caret(line: Line, p: Point) {
    let points = cache.get(line.block)
    if (!points) cache.set(line.block, (points = stops(line.block)))
    const x = along(p) - line.left
    return points.reduce((best, next) => (Math.abs(next.x - x) < Math.abs(best.x - x) ? next : best))
  }
  const origin = column.findIndex((l) => l.block === first)
  const anchor = caret(column[origin], point)
  return (p: Point) => {
    const x = along(p),
      y = down(p)
    let nearest = origin,
      distance = Infinity
    column.forEach((line, i) => {
      const dx = Math.max(0, line.left - x, x - line.right)
      const dy = Math.abs(y - line.top + line.block.size * 0.35)
      const score = dy + Math.min(line.block.size, dx) * 0.3
      if (score < distance) {
        nearest = i
        distance = score
      }
    })
    const focus = caret(column[nearest], p)
    const reverse = nearest < origin || (nearest === origin && focus.offset < anchor.offset)
    const from = reverse ? focus : anchor,
      to = reverse ? anchor : focus
    const range = column.slice(Math.min(nearest, origin), Math.max(nearest, origin) + 1)
    const firstLine = range[0],
      lastLine = range.at(-1)!
    const highlights = new Map<TextBlock, { left: number; width: number }>()
    for (const line of range) {
      const left = line === firstLine ? from.x : 0
      const right = line === lastLine ? to.x : line.block.width
      highlights.set(line.block, { left, width: Math.max(0, right - left) })
    }
    function draft() {
      const a = firstLine.block,
        b = lastLine.block
      let block = a.paragraph ?? a,
        start = (a.paragraphOffset ?? 0) + from.offset,
        end = (b.paragraphOffset ?? 0) + to.offset
      if (block !== (b.paragraph ?? b)) {
        // Only include objects touched by the drag. Preserve explicit line breaks between
        // independent lines, and the original soft-wrap separators inside a paragraph.
        let text = ''
        const gaps: number[] = []
        for (const [i, line] of range.entries()) {
          if (i) {
            const prev = range[i - 1],
              para = prev.block.paragraph
            const gap = (line.top - prev.top) / a.size
            if (gap >= 1 && gap <= 3) gaps.push(gap)
            if (para && para === line.block.paragraph) {
              text += para.text.slice(
                (prev.block.paragraphOffset ?? 0) + prev.block.text.length,
                line.block.paragraphOffset,
              )
            } else if (line.top - prev.top > line.block.size * 0.35) text += '\n'
            else if (line.left - prev.right > line.block.size * 0.25) text += ' '
          }
          text += line.block.text
        }
        block = {
          ...a,
          // A uniform drag selection is stronger evidence than adjacent paragraphs.
          spacing:
            gaps.length && Math.max(...gaps) - Math.min(...gaps) < 0.06
              ? gaps.reduce((sum, g) => sum + g, 0) / gaps.length
              : a.spacing,
          paragraph: undefined,
          paragraphOffset: undefined,
          advances: undefined,
          ids: range.flatMap((l) => l.block.ids),
          text,
          span: lastLine.top - firstLine.top,
          width: Math.max(...range.map((l) => l.right - firstLine.left)),
        }
        start = from.offset
        end = text.length - b.text.length + to.offset
      }
      const selection: TextRange = { start, end, direction: reverse ? 'backward' : 'forward' }
      return { original: block, block, selection }
    }
    return { highlights, draft }
  }
}
