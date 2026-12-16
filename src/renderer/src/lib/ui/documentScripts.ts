import {
  documentScriptLookup,
  type DocumentScriptOptions,
  type DocumentScript
} from '$lib/core/documentScripts'
import { ensureScriptFont, fontCss, scriptFontFamily, drawnFontFamily } from '$lib/script/fonts'
import { drawnGlyphs, buildDrawnFont } from '$lib/script/drawnFont'
import type { Script } from '$lib/core/model'

const attr = 'data-qon-script-source'
type Options = DocumentScriptOptions & { revision: string; css?: string }
const ignored =
  'pre,code,kbd,samp,math,style,script,textarea,[data-note-definition],[data-qon-formula],[data-qon-bookmark],.qon-note-ref,.qe-line,.qe-caption,.qe-analysis'
function projectText(
  root: HTMLElement,
  options: DocumentScriptOptions,
  exporting = false,
  saved?: Range | null
): Set<Script> {
  const used = new Set<Script>()
  const lookup = documentScriptLookup(options)
  const css = new Map<HTMLElement, DocumentScript | undefined>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const items: { node: Text; item: DocumentScript; raw: string; text: string }[] = []
  const parentFamily = getComputedStyle(root.parentElement ?? root).fontFamily
  while (walker.nextNode()) {
    const node = walker.currentNode as Text,
      parent = node.parentElement!
    if (!node.data.trim() || parent.closest(ignored + ', [' + attr + ']')) continue
    if (!css.has(parent)) {
      const family = getComputedStyle(parent).fontFamily
      // 没有给这段文字应用字体时，系统正文字体即使与某套文字同名，也不能接管整篇文章。
      css.set(
        parent,
        family === parentFamily && !parent.closest('[style*="font-family"]')
          ? undefined
          : lookup(family)
      )
    }
    const item = css.get(parent)
    if (!item) continue
    const word = parent.closest<HTMLElement>('[data-kind="lexeme"][data-id]')
    const text = item.convert(node.data, word?.dataset.id)
    items.push({ node, item, raw: node.data, text })
    used.add(item.script)
  }
  for (const sc of used) ensureScriptFont(sc)
  const selection = document.getSelection()
  const ranges = [saved, selection?.rangeCount ? selection.getRangeAt(0) : null].filter(
    (r): r is Range => !!r && root.contains(r.commonAncestorContainer)
  )
  for (const { node, item, raw, text } of items) {
    const span = document.createElement('span')
    span.setAttribute(attr, raw)
    span.dataset.qonScript = item.script.id
    span.style.cssText = fontCss(item.script)
    if (exporting) {
      const override = options.overrides?.[item.script.id]
      const families = [drawnFontFamily(item.script), override, scriptFontFamily(item.script)]
      span.style.fontFamily =
        families
          .filter(Boolean)
          .map((f) => JSON.stringify(f))
          .join(',') + ',serif'
    }
    const output = document.createTextNode(text)
    span.append(output)
    const offsets = ranges.map((range) => ({
      range,
      start:
        range.startContainer === node
          ? Math.round((range.startOffset * output.length) / node.length)
          : undefined,
      end:
        range.endContainer === node
          ? Math.round((range.endOffset * output.length) / node.length)
          : undefined
    }))
    node.replaceWith(span)
    for (const { range, start, end } of offsets) {
      if (start != null) range.setStart(output, start)
      if (end != null) range.setEnd(output, end)
    }
  }
  return used
}

// 进入编辑前撤下显示层，不把映射后的字形、映射产生的额外字符写回原文。
export function revealDocumentSource(root: HTMLElement, saved?: Range | null): void {
  const spans = [...root.querySelectorAll<HTMLElement>('[' + attr + ']')]
  if (!spans.length) return
  const selection = document.getSelection()
  const ranges = [saved, selection?.rangeCount ? selection.getRangeAt(0) : null].filter(
    (r): r is Range => !!r && root.contains(r.commonAncestorContainer)
  )
  for (const span of spans) {
    const node = document.createTextNode(span.getAttribute(attr) ?? '')
    const boundaries = ranges.map((r) => {
      const offset = (n: Node, i: number): number | undefined =>
        span.contains(n)
          ? Math.round(
              (node.length * i) / Math.max(1, n instanceof Text ? n.length : n.childNodes.length)
            )
          : undefined
      return {
        r,
        start: offset(r.startContainer, r.startOffset),
        end: offset(r.endContainer, r.endOffset)
      }
    })
    span.replaceWith(node)
    for (const { r, start, end } of boundaries) {
      if (start != null) r.setStart(node, start)
      if (end != null) r.setEnd(node, end)
    }
  }
}
export function originalDocumentText(node: Node): string {
  if (node instanceof HTMLElement && node.hasAttribute(attr)) return node.getAttribute(attr) ?? ''
  if (node instanceof Text) return node.data
  return [...node.childNodes].map(originalDocumentText).join('')
}
export function originalDocumentRange(range: Range): string {
  const container = range.commonAncestorContainer
  const parent = (
    container instanceof Element ? container : container.parentElement
  )?.closest<HTMLElement>('[' + attr + ']')
  if (parent) {
    const raw = parent.getAttribute(attr) ?? ''
    const before = range.cloneRange()
    before.selectNodeContents(parent)
    before.setEnd(range.startContainer, range.startOffset)
    const scale = raw.length / Math.max(1, parent.textContent?.length ?? 0)
    return raw.slice(
      Math.round(before.toString().length * scale),
      Math.round((before.toString().length + range.toString().length) * scale)
    )
  }
  return originalDocumentText(range.cloneContents())
}

export function documentScripts(
  node: HTMLElement,
  options: Options
): { update: (o: Options) => void; destroy: () => void } {
  let live = true,
    pending = false
  const observer = new MutationObserver(() => schedule())
  function paint(): void {
    pending = false
    if (!live) return
    observer.disconnect()
    const roots = node.matches('[data-doc-sample]')
      ? [node]
      : node.querySelectorAll<HTMLElement>('[data-doc-content]')
    for (const root of roots) {
      if (root.matches('[data-doc-visual]') && root.contains(document.activeElement)) continue
      if (!root.querySelector('[style*="font-family"],[' + attr + ']') && !options.css) continue
      if (
        !options.project.languages.some((l) => l.scripts.length) &&
        !root.querySelector('[' + attr + ']')
      )
        continue
      if (root.querySelector('[' + attr + ']')) revealDocumentSource(root)
      projectText(root, options)
    }
    observer.observe(node, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style']
    })
  }
  function schedule(): void {
    if (live && !pending) {
      pending = true
      queueMicrotask(paint)
    }
  }
  const reveal = (event: Event): void => {
    const root =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-doc-visual]')
        : null
    if (root && root.isContentEditable) revealDocumentSource(root)
  }
  // 应用字体时立刻预览。下一次真正输入前恢复文本，保留编辑器的光标和选区。
  const showFont = (e: Event): void => {
    if (
      e.target instanceof HTMLElement &&
      e.target.matches('[data-doc-visual]') &&
      e instanceof CustomEvent
    )
      projectText(e.target, options, false, e.detail)
  }
  const copy = (e: ClipboardEvent): void => {
    const selection = getSelection()
    if (!selection?.rangeCount || selection.isCollapsed || !e.clipboardData) return
    const range = selection.getRangeAt(0)
    if (
      !node.contains(range.commonAncestorContainer) ||
      ![...node.querySelectorAll('[' + attr + ']')].some((s) => range.intersectsNode(s))
    )
      return
    e.clipboardData.setData('text/plain', originalDocumentRange(range))
    e.preventDefault()
  }
  node.addEventListener('focusin', reveal, true)
  node.addEventListener('beforeinput', reveal, true)
  node.addEventListener('document-font-applied', showFont)
  node.addEventListener('focusout', schedule)
  node.addEventListener('copy', copy)
  schedule()
  return {
    update(next) {
      options = next
      schedule()
    },
    destroy() {
      live = false
      observer.disconnect()
      node.removeEventListener('focusin', reveal, true)
      node.removeEventListener('beforeinput', reveal, true)
      node.removeEventListener('document-font-applied', showFont)
      node.removeEventListener('focusout', schedule)
      node.removeEventListener('copy', copy)
    }
  }
}

export function exportScriptText(
  markup: string,
  css: string,
  options: DocumentScriptOptions
): { html: string; fonts: string } {
  if (
    typeof document === 'undefined' ||
    !options.project.languages.some((l) => l.scripts.length) ||
    !/(?:font-family|font\s*:)/i.test(css + markup)
  )
    return { html: markup, fonts: '' }
  const host = document.createElement('div')
  host.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;inset:0;overflow:hidden'
  const shadow = host.attachShadow({ mode: 'closed' }),
    style = document.createElement('style'),
    root = document.createElement('div')
  root.setAttribute('data-doc-content', '')
  root.innerHTML = markup
  style.textContent = css
  shadow.append(style, root)
  document.body.append(host)
  try {
    const used = projectText(root, options, true)
    let fonts = ''
    for (const sc of used) {
      const url = sc.font.dataUrl
      if (
        url &&
        /^data:font\/(?:ttf|otf|woff2?);base64,[a-z0-9+/]+=*$/i.test(url) &&
        /^[a-z0-9_-]+$/i.test(sc.id)
      )
        fonts += '@font-face{font-family:"' + scriptFontFamily(sc) + '";src:url("' + url + '")}'
      const drawn = drawnGlyphs(sc)
      if (drawn.length && /^[a-z0-9_-]+$/i.test(sc.id)) {
        const name = drawnFontFamily(sc),
          font = buildDrawnFont(sc, name)
        if (font) {
          const bytes = new Uint8Array(font)
          let data = ''
          for (let i = 0; i < bytes.length; i += 8192)
            data += String.fromCharCode(...bytes.subarray(i, i + 8192))
          fonts +=
            '@font-face{font-family:"' +
            name +
            '";src:url("data:font/ttf;base64,' +
            btoa(data) +
            '")}'
        }
      }
    }
    return { html: used.size ? root.innerHTML : markup, fonts }
  } finally {
    host.remove()
  }
}
