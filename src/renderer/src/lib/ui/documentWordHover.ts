import { createSentence } from '$lib/core/factory'
import type { Id, Project, Sentence } from '$lib/core/model'
import { analyzeSentence } from '$lib/engine/gloss'
import { tokenizeOptionsFor } from '$lib/engine/gloss/assign'
import { collectEvidence } from '$lib/engine/gloss/candidates'
import { WordResolver } from '$lib/engine/gloss/resolve'
import { spanTokens, tokensMatchText } from '$lib/engine/gloss/tokens'
import { showTokenHover } from '$lib/ui/showTokenHover'
import { wordHover } from '$lib/state/wordHover.svelte'

interface Context {
  project: Project
  languageId: Id | null | undefined
  revision: string
}

function paragraphWords(
  project: Project,
  languageId: Id,
  text: string
): { sentence: Sentence; spans: { start: number; end: number; at: number }[] } {
  const options = tokenizeOptionsFor(project, languageId)
  const saved = project.sentences.find(
    (sentence) => sentence.languageId === languageId && sentence.text === text
  )
  const base = saved ?? { ...createSentence(languageId), text }
  const sentence =
    saved &&
    tokensMatchText(
      text,
      saved.tokens.map((token) => token.surface),
      options
    )
      ? saved
      : analyzeSentence(project, { ...base, tokens: [...base.tokens] })
  let end = 0
  const spans = spanTokens(
    text,
    sentence.tokens.map((token) => token.surface),
    options
  ).map((span) => {
    const start = end
    end += span.text.length
    return { start, end, at: span.at }
  })
  return { sentence, spans }
}

/** 不拆写预览 DOM；按鼠标下面的真实文字命中，链接、选择和复制仍用原文。 */
export function documentWordHover(
  node: HTMLElement,
  context: () => Context
): { update: (next: () => Context) => void; destroy: () => void } {
  let getContext = context
  let owner: Project | null = null
  let language: Id | null = null
  let revision = ''
  let resolver: WordResolver
  let cached: { block: Element; text: string; words: ReturnType<typeof paragraphWords> } | null =
    null
  let last: { node: Node; start: number; end: number } | null = null
  const leave = (): void => {
    last = null
    wordHover.hide()
  }
  const move = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element) || target.closest('pre,code,button,input,textarea'))
      return leave()
    const { project, languageId, revision: currentRevision } = getContext()
    const changed = owner !== project || language !== languageId || revision !== currentRevision
    if (changed) {
      owner = project
      language = languageId ?? null
      revision = currentRevision
      cached = null
      last = null
      let evidence: ReturnType<typeof collectEvidence> | undefined
      resolver = new WordResolver(
        project,
        language,
        () => (evidence ??= collectEvidence(project.sentences, languageId ?? ''))
      )
    }
    const link = target.closest<HTMLElement>('[data-kind][data-id]')
    if (link) {
      if (last?.node === link) return
      last = { node: link, start: 0, end: 0 }
      if (link.dataset.kind === 'lexeme')
        wordHover.show(link.dataset.id!, link.getBoundingClientRect())
      else if (link.dataset.kind === 'morpheme')
        wordHover.showMorpheme(link.dataset.id!, link.getBoundingClientRect())
      else leave()
      return
    }
    if (!languageId || !resolver) return leave()
    const doc = node.ownerDocument
    const atPoint = doc.caretPositionFromPoint?.(event.clientX, event.clientY)
    const range = atPoint ? null : doc.caretRangeFromPoint?.(event.clientX, event.clientY)
    const textNode = atPoint?.offsetNode ?? range?.startContainer
    const caretOffset = atPoint?.offset ?? range?.startOffset
    if (
      !textNode ||
      caretOffset === undefined ||
      textNode.nodeType !== Node.TEXT_NODE ||
      !target.contains(textNode)
    )
      return leave()
    const leaf = textNode as Text
    const block = leaf.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,blockquote,div')
    if (!block || !node.contains(block)) return leave()
    if (last?.node === leaf && caretOffset > last.start && caretOffset < last.end) return
    const text = block.textContent ?? ''
    if (cached?.block !== block || cached.text !== text)
      cached = { block, text, words: paragraphWords(project, languageId, text) }
    const before = node.ownerDocument.createRange()
    before.selectNodeContents(block)
    before.setEnd(leaf, 0)
    const leafStart = before.toString().length
    const offset = leafStart + caretOffset
    for (const span of cached.words.spans) {
      if (span.start > offset) break
      if (span.at < 0 || span.end < offset) continue
      const start = Math.max(0, span.start - leafStart)
      const end = Math.min(leaf.length, span.end - leafStart)
      if (start >= end) continue
      before.setStart(leaf, start)
      before.setEnd(leaf, end)
      const rect = Array.from(before.getClientRects()).find(
        (r) =>
          event.clientX >= r.left &&
          event.clientX <= r.right &&
          event.clientY >= r.top &&
          event.clientY <= r.bottom
      )
      if (!rect) continue
      if (last?.node === leaf && last.start === start && last.end === end) return
      last = { node: leaf, start, end }
      showTokenHover(resolver, cached.words.sentence, cached.words.sentence.tokens[span.at], rect)
      return
    }
    leave()
  }
  node.addEventListener('mousemove', move)
  node.addEventListener('mouseleave', leave)
  return {
    update: (next) => {
      getContext = next
    },
    destroy: () => {
      node.removeEventListener('mousemove', move)
      node.removeEventListener('mouseleave', leave)
      if (last) wordHover.hide(true)
    }
  }
}
