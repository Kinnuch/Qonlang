/** 模板随正文保存为普通 CSS，旧版、文件夹工程和脱机导出都能直接使用。 */
export const documentTemplates = [
  'book',
  'journal',
  'notebook',
  'manual',
  'editorial',
  'slate'
] as const
export type DocumentTemplateId = (typeof documentTemplates)[number]

interface Palette {
  paper: string
  ink: string
  accent: string
}
interface Design {
  light: Palette
  dark: Palette
  font: string
  leading: number
  width: string
  details: string
}
const serif = '"Gentium Plus", Georgia, "Noto Serif SC", "Songti SC", SimSun, serif'
const sans = 'Inter, system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
const mono = 'ui-monospace, "Cascadia Code", Consolas, monospace'

export const templateDesigns: Record<DocumentTemplateId, Design> = {
  book: {
    light: { paper: '#fcf8ee', ink: '#372d22', accent: '#8c4324' },
    dark: { paper: '#28221c', ink: '#f1e8d7', accent: '#efb888' },
    font: serif,
    leading: 1.85,
    width: '45em',
    details: `h1 { text-align: center; font-weight: 500; letter-spacing: .055em; }
h2 { border-block-end: 3px double var(--qd-rule); padding-block-end: .24em; }
p + p { text-indent: 1.6em; }
blockquote { border: none; border-block: 1px solid var(--qd-rule); background: transparent; font-style: italic; }
hr { max-inline-size: 5em; border-block-start: 3px double var(--qd-accent); }`
  },
  journal: {
    light: { paper: '#ffffff', ink: '#20252d', accent: '#234e76' },
    dark: { paper: '#1c232c', ink: '#eef2f6', accent: '#a9ccec' },
    font: serif,
    leading: 1.63,
    width: '47em',
    details: `h1 { border-block-end: 2px solid currentColor; padding-block-end: .42em; }
h2 { font-size: 1.32em; }
h3 { font-style: italic; font-weight: 500; }
table { border-block: 2px solid var(--qd-ink); }
td, th { border: 0; background: transparent; }
th { border-block-end: 1px solid var(--qd-ink); color: var(--qd-ink); }
tbody tr:nth-child(even) { background: transparent; }
blockquote { border-inline-start: 1px solid var(--qd-rule); background: transparent; font-size: .94em; }`
  },
  notebook: {
    light: { paper: '#f6f9f2', ink: '#203c32', accent: '#166248' },
    dark: { paper: '#172b25', ink: '#e5f4ea', accent: '#92dbbb' },
    font: sans,
    leading: 1.9,
    width: '48em',
    details: `body { background-image: repeating-linear-gradient(0deg, transparent 0, transparent calc(1.9em - 1px), var(--qd-wash) calc(1.9em - 1px), var(--qd-wash) 1.9em); }
h1 { font-weight: 700; }
h2 { border-inline-start: .23em solid var(--qd-accent); padding-inline-start: .55em; }
h3 { text-decoration: underline; text-underline-offset: .24em; text-decoration-color: var(--qd-rule); }
blockquote, a[class~="qe"] { border: 1px dashed var(--qd-accent); border-radius: .48em; background: var(--qd-paper); }
table { background: var(--qd-paper); }`
  },
  manual: {
    light: { paper: '#f7f9ff', ink: '#202e49', accent: '#244dac' },
    dark: { paper: '#151e32', ink: '#eaf0ff', accent: '#9db9ff' },
    font: sans,
    leading: 1.65,
    width: '56em',
    details: `body { border-block-start: 4px solid var(--qd-accent); }
h1 { font-weight: 750; }
h2 { padding: .38em .6em; background: var(--qd-wash); border-radius: .26em; font-size: 1.3em; }
h3, th { font-family: ${mono}; }
th { background: var(--qd-accent); color: var(--qd-paper); }
pre { border-inline-start: 3px solid var(--qd-accent); border-radius: .4em; }
a[class~="qe"] { border: 1px solid var(--qd-rule); border-radius: .34em; }`
  },
  editorial: {
    light: { paper: '#fffaf8', ink: '#2b2022', accent: '#ae283e' },
    dark: { paper: '#2e1e23', ink: '#ffecef', accent: '#ff9dae' },
    font: sans,
    leading: 1.75,
    width: '49em',
    details: `h1 { font-family: ${serif}; font-size: 2.35em; font-weight: 750; line-height: 1.15; }
h2 { border-block-start: 2px solid var(--qd-accent); padding-block-start: .42em; font-size: 1.65em; }
h3 { font-family: ${serif}; font-size: 1.3em; }
blockquote { border: none; background: transparent; color: var(--qd-accent); font-family: ${serif}; font-size: 1.28em; font-style: italic; }
td, th { border-inline: 0; }
hr { border-block-start: 4px solid var(--qd-accent); width: 3.2em; margin-inline: 0; }`
  },
  slate: {
    light: { paper: '#17212b', ink: '#e4edf2', accent: '#85daca' },
    dark: { paper: '#101a23', ink: '#dfecf2', accent: '#82daca' },
    font: sans,
    leading: 1.82,
    width: '46em',
    details: `h1 { font-weight: 550; color: var(--qd-accent); }
h2 { border-block-end: 1px solid var(--qd-rule); padding-block-end: .32em; }
h3 { font-family: ${mono}; }
blockquote, a[class~="qe"] { border-radius: .4em; border-inline-start-width: 2px; }
pre { border: 1px solid var(--qd-rule); }
th { background: var(--qd-wash); }`
  }
}

export function templateCss(id: DocumentTemplateId): string {
  const item = templateDesigns[id]
  return `body {
  --qd-paper: light-dark(${item.light.paper}, ${item.dark.paper});
  --qd-ink: light-dark(${item.light.ink}, ${item.dark.ink});
  --qd-accent: light-dark(${item.light.accent}, ${item.dark.accent});
  --qd-rule: color-mix(in srgb, var(--qd-ink) 25%, var(--qd-paper));
  --qd-wash: color-mix(in srgb, var(--qd-accent) 9%, var(--qd-paper));
  box-sizing: border-box;
  inline-size: 100%;
  min-inline-size: 0;
  max-inline-size: ${item.width};
  margin-inline: auto;
  padding: clamp(.8em, 4%, 2.3em);
  background: var(--qd-paper);
  color: var(--qd-ink);
  font-family: ${item.font};
  font-size: 1rem;
  line-height: ${item.leading};
  overflow-wrap: anywhere;
}
article { color: inherit; line-height: inherit; }
h1, h2, h3, h4, h5, h6 {
  margin: 1.35em 0 .55em;
  font-weight: 650;
  line-height: 1.35;
  color: var(--qd-accent);
  letter-spacing: normal;
  text-transform: none;
  break-after: avoid;
}
h1 { color: var(--qd-ink); font-size: 2em; }
h2 { font-size: 1.45em; }
h3 { font-size: 1.16em; }
h1:first-child, h2:first-child, h3:first-child { margin-block-start: 0; }
p { margin-block: .65em; }
ul, ol { padding-inline-start: 1.6em; }
li { margin-block: .25em; }
a, a:visited, a[class~="wl"] { color: var(--qd-accent); text-underline-offset: .2em; }
hr { margin-block: 1.7em; border: none; border-block-start: 1px solid var(--qd-rule); }
blockquote, a[class~="qe"] {
  margin: 1em 0;
  padding: .65em 1em;
  border-inline-start: 3px solid var(--qd-accent);
  background: var(--qd-wash);
  color: var(--qd-ink);
  text-decoration: none;
  break-inside: avoid;
}
a[class~="qe"] { display: block; }
a[class~="qe"] [class~="qe-caption"], a[class~="qe"] small { color: var(--qd-accent); }
code, pre { font-family: ${mono}; font-size: .92em; color: var(--qd-ink); background: var(--qd-wash); }
code { padding: .06em .28em; border-radius: .2em; }
pre { padding: .8em 1em; overflow: auto; }
pre code { padding: 0; background: transparent; font-size: inherit; }
table { margin-block: 1.1em; max-inline-size: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: .36em .65em; border: 1px solid var(--qd-rule); }
th { color: var(--qd-accent); background: var(--qd-wash); text-align: start; }
tbody tr:nth-child(even) { background: color-mix(in srgb, var(--qd-wash) 48%, var(--qd-paper)); }
img { max-inline-size: 100%; block-size: auto; }
${item.details}
@media print {
  body { --qd-paper: white; --qd-ink: #181818; --qd-accent: ${id === 'slate' ? '#1d6057' : item.light.accent}; padding: 0; background: white; }
  table { break-inside: auto; }
  tr { break-inside: avoid; }
}`
}

const endMarker = '/* Qonlang:end-template */'
function templateBlock(id: DocumentTemplateId): string {
  return '/* Qonlang:template=' + id + ':v1 */\n' + templateCss(id) + '\n' + endMarker
}

/** 只替换软件生成的末尾样式段。自行修改过的内容按普通 CSS 保留，不根据相似的注释删代码。 */
export function documentTemplateParts(css = ''): { id: DocumentTemplateId | null; custom: string } {
  if (css.endsWith(endMarker)) {
    for (const id of documentTemplates) {
      const block = templateBlock(id)
      if (css === block) return { id, custom: '' }
      if (css.endsWith('\n' + block)) return { id, custom: css.slice(0, -block.length - 1) }
    }
  }
  return { id: null, custom: css }
}

export function applyDocumentTemplate(
  css: string | undefined,
  id: DocumentTemplateId | null
): string {
  const { custom } = documentTemplateParts(css)
  return id ? (custom ? custom + '\n' : '') + templateBlock(id) : custom
}
