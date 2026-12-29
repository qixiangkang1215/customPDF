// A PDF line can switch fonts at every change of script, even between a
// postal code and the following Chinese character.
export type FontStyle = {
  latin?: string
  cjk?: string
  italic?: boolean
  opacity?: number
}

export function isCjk(char: string) {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uffef]/u.test(
    char,
  )
}

export function identifyFont(base: string, flags: number, text: string): FontStyle {
  const name = base.replace(/^[A-Z]{6}\+/, '').replace(/[\s_-]/g, '')
  const italic = !!(flags & 64) || /italic|oblique/i.test(name)
  if (/NotoSansSC|SourceHanSans|思源黑体/i.test(name)) return {}
  const families: [RegExp, string][] = [
    [/fangsong|仿宋/i, 'FangSong'],
    [/kaiti|楷体/i, 'KaiTi'],
    [/simsun|宋体|songti|stsong|mingliu|notoserif|sourcehanserif/i, 'SimSun'],
    [/simhei|黑体|heiti/i, 'SimHei'],
    [/yahei|雅黑/i, 'Microsoft YaHei'],
    [/times|^tnr/i, 'Times New Roman'],
    [/arial|helvetica/i, 'Arial'],
    [/courier/i, 'Courier New'],
    [/calibri/i, 'Calibri'],
    [/centurygothic/i, 'Century Gothic'],
  ]
  const family = families.find(([test]) => test.test(name))?.[1]
  if (isCjk(text)) return { cjk: family ?? (flags & 2 ? 'SimSun' : undefined) }
  return { latin: family ?? (flags & 2 ? 'Times New Roman' : undefined), italic }
}

export function inputFamily(style: FontStyle) {
  const families = new Set([style.latin, style.cjk, 'PaperSC'])
  return [...families]
    .filter(Boolean)
    .map((name) => '"' + name + '"')
    .join(', ')
}
