import { ruleGuideHtml } from './preview.mjs'
const byId = (id) => document.getElementById(id)
const lang = byId('lang'),
  source = byId('source'),
  save = byId('save'),
  status = byId('status'),
  preview = byId('preview'),
  jump = byId('jump'),
  download = byId('download')
let selected = 'zh',
  version = '',
  original = '',
  timer,
  saving = false,
  conflict = false
const dirty = () => source.value !== original
function render() {
  preview.innerHTML = ruleGuideHtml(source.value)
  const current = jump.value,
    options = [new Option('跳到章节…', '')]
  let inCode = false,
    offset = 0
  for (const line of source.value.split('\n')) {
    if (
      line.trimStart().startsWith('~~~') ||
      line.trimStart().startsWith(String.fromCharCode(96).repeat(3))
    )
      inCode = !inCode
    if (!inCode && /^#{1,3}\s/.test(line))
      options.push(
        new Option(line.replace(/^#+\s+/, '').replace(/\s*\{#[\w-]+\}\s*$/, ''), String(offset))
      )
    offset += line.length + 1
  }
  jump.replaceChildren(...options)
  jump.value = current
}
function refresh() {
  save.disabled = saving || !dirty() || conflict
  status.textContent = conflict
    ? '原文版本冲突'
    : saving
      ? '正在保存…'
      : dirty()
        ? '有未保存的修改'
        : '已保存到测试版源码'
}
async function load(value) {
  const previous = selected
  source.disabled = true
  lang.disabled = true
  save.disabled = true
  try {
    const response = await fetch('/guide/' + value)
    if (!response.ok) throw Error(await response.text())
    const data = await response.json()
    selected = value
    version = data.version
    original = data.text
    source.value = data.text
    source.scrollTop = 0
    download.href = '/export/' + value + '.md'
    conflict = false
    render()
    refresh()
  } catch (e) {
    lang.value = previous
    status.textContent = String(e)
  } finally {
    source.disabled = !version
    lang.disabled = false
  }
}
async function persist() {
  if (saving || !dirty() || conflict) return
  saving = true
  lang.disabled = true
  const text = source.value
  refresh()
  try {
    const response = await fetch('/guide/' + selected, {
      method: 'PUT',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'If-Match': version,
        'X-Editor-Token': document.querySelector('meta[name="editor-token"]').content
      },
      body: text
    })
    if (!response.ok) {
      conflict = response.status === 409
      throw Error(await response.text())
    }
    version = (await response.json()).version
    original = text
    saving = false
    refresh()
  } catch (e) {
    saving = false
    refresh()
    status.textContent = e.message
  } finally {
    lang.disabled = false
  }
}
source.addEventListener('input', () => {
  refresh()
  clearTimeout(timer)
  timer = setTimeout(render, 120)
})
lang.onchange = () => {
  if (dirty() && !confirm('放弃当前未保存的修改并切换语言？')) {
    lang.value = selected
    return
  }
  void load(lang.value)
}
jump.onchange = () => {
  if (!jump.value) return
  const at = Number(jump.value)
  source.focus()
  source.setSelectionRange(at, at)
  const headings = Array.from(jump.options)
  preview
    .querySelectorAll('h2,h3,h4')
    [headings.indexOf(jump.selectedOptions[0]) - 1]?.scrollIntoView({ block: 'nearest' })
}
save.onclick = persist
download.onclick = (event) => {
  if (!dirty()) return
  event.preventDefault()
  const url = URL.createObjectURL(new Blob([source.value], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'Qonlang-rule-syntax.' + selected + '.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void persist()
  }
})
window.addEventListener('beforeunload', (e) => {
  if (dirty()) {
    e.preventDefault()
    e.returnValue = ''
  }
})
void load(selected)
