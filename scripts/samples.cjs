// Regenerate the bundled sample PDFs on Windows using Chromium and local fonts.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const logo = fs.readFileSync('public/logo.svg', 'utf8')
const guide = [
  [
    '欢迎使用纸屿 PDF',
    '文件留在电脑上，随时打开，随手整理。',
    [
      [
        '打开文件',
        '把 PDF 拖到工作台，或按 Ctrl + O 选择本地文件。点亮星标，以后可从「我的收藏」快速打开。',
      ],
      [
        '解析与转换',
        '在「PDF 解析」中查看每页文字并复制内容。在「格式转换」中选择文本、结构化数据或图片，按需指定页码。',
      ],
      [
        '对比版本',
        '打开示例中的山野旅行计划，切换至「文档对比」，选择另一版计划。逐页查看文字增删和画面变化。',
      ],
    ],
  ],
  [
    '编辑与整理',
    '保留原始文件，另存一份新的 PDF。',
    [
      [
        '编辑原文',
        '点击原文直接修改，按 Enter 应用或 Esc 取消。拖动工具栏上的十字图标调整位置，也可以添加文字、图片和手绘标记。',
      ],
      ['调整页面', '旋转、移动、复制或删除当前页，也可以在当前页后插入空白页。按 Ctrl + Z 撤销。'],
      [
        '拆分文件',
        '输入 1, 3-5 可提取指定页，也可把每一页分别保存为一个 PDF。多份结果会自动打包成 ZIP。',
      ],
    ],
  ],
]
function trip(v) {
  return [
    [
      '山野旅行计划',
      v ? '修订版   /   两天一夜 · 秋日篇' : '初稿   /   两天一夜 · 秋日篇',
      [
        [
          '第一天 · 湖畔集合',
          v
            ? '08:30 在南站东门集合，乘车前往白桦湖。沿湖岸步道抵达松林营地。'
            : '09:00 在南站西门集合，乘车前往白桦湖。沿湖岸步道抵达松林营地。',
        ],
        ['第二天 · 山顶日出', '清晨从营地出发，穿过林间小径。日出后原路返回，午后搭乘巴士回城。'],
        [
          '预算',
          v ? '人均 480 元，含往返车票、营地费用及三餐。' : '人均 420 元，含往返车票和营地费用。',
        ],
      ],
    ],
    [
      '行前准备',
      '轻装出发，带走自己的垃圾。',
      [
        ['随身物品', '背包、登山鞋、保暖外套、遮阳帽和充电宝。'],
        ['露营装备', '帐篷、睡袋、防潮垫和头灯。'],
        ['旅途记录', '在湖边拍一张集体照，回来后一起整理旅行相册。'],
      ],
    ],
  ]
}
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      webPreferences: { offscreen: true },
      show: false,
      width: 800,
      height: 1000,
    })
    const load = (html) => win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    await load('<body style="margin:0">' + logo.replace('<svg ', '<svg width="256" height="256" '))
    await new Promise((resolve) => setTimeout(resolve, 500))
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 256, height: 256 })
    fs.writeFileSync('public/icon.png', img.toPNG())
    for (const [id, pages] of [guide, trip(false), trip(true)].entries()) {
      const title = pages[0][0] + (id === 2 ? '（修订版）' : '')
      await load(
        `<!doctype html><meta charset="utf-8"><title>${title}</title><style>
    @page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:"Microsoft YaHei";color:#172946}
    section{width:210mm;height:296mm;padding:22mm;position:relative;break-after:page}
    section:last-child{break-after:auto}svg{width:34px;vertical-align:middle;margin-right:12px}
    header{color:#315fea;font:bold 18px Arial;letter-spacing:2px}h1{font-size:44px;margin:58px 0 12px}
    h2{font-size:22px;margin:36px 0 10px}p{font-size:18px;color:#47546d;line-height:1.85;margin:0}
    hr{border:0;border-top:2px solid #416ff0;margin:40px 0 0}
    footer{position:absolute;bottom:72px;color:#5173c2;letter-spacing:2px}
    </style>` +
          pages
            .map(
              (
                [heading, sub, parts],
                i,
              ) => `<section><header>${logo} 纸屿 PDF</header><h1>${heading}</h1><p>${sub}</p><hr>
      ${parts.map(([h, t], j) => `<h2>0${j + 1}　${h}</h2><p>${t}</p>`).join('')}
      <footer>纸屿   /   示例文档　　 0${i + 1}   —   02</footer></section>`,
            )
            .join(''),
      )
      fs.writeFileSync(
        'public/sample' + id + '.pdf',
        await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }),
      )
    }
    app.quit()
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
