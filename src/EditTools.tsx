import { tr } from './i18n'
import { useRef } from 'react'
import {
  TextCursorInput,
  Type,
  ImagePlus,
  Highlighter,
  Pencil,
  Square,
  Circle,
  MoveUpRight,
  Minus,
  MousePointer2,
} from 'lucide-react'
import type { Tool } from './EditorLayer'
import type { Brush, ImageFile } from './editing'
const tools = [
  ['edit', '编辑原文', TextCursorInput],
  ['text', '添加文字', Type],
  ['image', '插入图片', ImagePlus],
  ['mark', '高亮', Highlighter],
  ['pen', '画笔', Pencil],
  ['arrow', '箭头', MoveUpRight],
  ['rect', '矩形', Square],
  ['ellipse', '椭圆', Circle],
  ['line', '直线', Minus],
] as const
const colors = ['#182337', '#3166ed', '#ed4848', '#ff982d', '#ffdc28', '#0ba77f', '#8953ed']
export function EditTools({
  tool,
  choose,
  count,
  active,
  brush,
  change,
  image,
  insert,
  notice,
}: {
  tool: Tool
  choose: (t: Tool) => void
  count: number
  active: boolean
  brush: Brush
  change: (b: Brush) => void
  image?: ImageFile
  insert: (f: ImageFile) => void
  notice: (s: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  async function loadImage(file: File) {
    try {
      const bmp = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      const factor = Math.min(1, 4000 / Math.max(bmp.width, bmp.height))
      canvas.width = Math.max(1, Math.round(bmp.width * factor))
      canvas.height = Math.max(1, Math.round(bmp.height * factor))
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
      bmp.close()
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw Error()
      insert({
        data: new Uint8Array(await blob.arrayBuffer()),
        name: file.name,
        ratio: canvas.width / canvas.height,
      })
      choose('image')
    } catch {
      notice(tr('无法打开图片，请选择 PNG、JPG 或 WebP'))
    }
  }
  const drawing = !['edit', 'text', 'image'].includes(tool)
  return (
    <>
      <div className="editHeading">
        <h2>{tr('编辑 PDF')}</h2>
        {tool === 'edit' && count > 0 && <span>{tr('{0} 处可编辑', count)}</span>}
      </div>
      <input
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp"
        ref={input}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void loadImage(file)
          e.target.value = ''
        }}
      />
      <div className="modes">
        {tools.map(([id, title, Ic]) => (
          <button
            key={id}
            className={tool === id ? 'active' : ''}
            onClick={() => (id === 'image' ? input.current?.click() : choose(id))}
          >
            <Ic />
            {tr(title)}
          </button>
        ))}
      </div>
      {drawing && (
        <div className="brushPanel">
          <div className="swatches">
            {colors.map((c) => (
              <button
                key={c}
                title={c}
                className={brush.color === c ? 'picked' : ''}
                onClick={() => change({ ...brush, color: c })}
                style={{ background: c }}
              />
            ))}
            <input
              type="color"
              aria-label={tr('自定义颜色')}
              value={brush.color}
              onChange={(e) => change({ ...brush, color: e.target.value })}
            />
          </div>
          {tool !== 'mark' && (
            <label>
              {tr('线宽')}
              <input
                type="range"
                min="1"
                max="12"
                value={brush.weight}
                onChange={(e) => change({ ...brush, weight: +e.target.value })}
              />
              {brush.weight} pt
            </label>
          )}
        </div>
      )}
      <div className="toolHint">
        <MousePointer2 size={16} />
        <span>
          {active
            ? tr('页面放不下时会自动插入续页。Shift + Enter 换行，Enter 应用，Esc 取消。')
            : tool === 'edit'
              ? count === -1
                ? tr('正在识别可编辑文字…')
                : count === -2
                  ? tr('无法读取原文，可使用添加文字和绘图工具。')
                  : count === 0
                    ? tr('未识别到可编辑文字。扫描件或轮廓文字可使用添加文字工具。')
                    : tr('单击编辑原文，按住鼠标跨行拖选，直接输入替换选中文字。')
              : tool === 'text'
                ? tr('点击页面空白处，直接输入新文字。')
                : tool === 'image'
                  ? image?.name + tr(' · 点击放置，或拖动指定图片宽度。')
                  : tool === 'pen'
                    ? tr('按住鼠标在页面上自由绘制。')
                    : tool === 'mark'
                      ? tr('按住鼠标拖出矩形，标记页面重点。')
                      : tr('在页面上按住鼠标拖动绘制。')}
        </span>
      </div>
    </>
  )
}
