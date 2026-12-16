import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseProject, serializeProject } from '$lib/core/serialize'
import {
  createDocEmbedResolver,
  embedCandidates,
  formatDocEmbed,
  parseDocEmbed,
  EMBED_KINDS
} from '$lib/core/docEmbeds'
import { renderDocument, documentHtmlPage } from '$lib/core/documentFormat'
import { buildSentenceDocReferences } from '$lib/core/docReferences'
import type { Project } from '$lib/core/model'

function sample(): Project {
  return parseProject(readFileSync(join(__dirname, '../../examples/Aelith.laim.json'), 'utf8'))
}
function options(project: Project) {
  const lookup = createDocEmbedResolver(project)
  return {
    resolve(inner: string) {
      const ref = parseDocEmbed(inner)
      return (ref && lookup(ref)) || { text: 'missing' }
    }
  }
}
describe('document embeds', () => {
  it('keeps ID-based sentence and phrase links inline without losing backlinks', () => {
    const p = sample()
    for (const kind of ['sentence', 'phrase'] as const) {
      const item = (kind === 'sentence' ? p.sentences : p.phrasebook)[0]
      const markdown = formatDocEmbed(kind, item.id, { linkOnly: true })
      const html = renderDocument({ markdown }, options(p))
      expect(html).toContain('data-id="' + item.id + '"')
      expect(html).not.toContain('qe-primary')
      expect(parseDocEmbed(markdown.slice(2, -2))?.linkOnly).toBe(true)
      const doc = p.docs[0]
      doc.markdown = markdown
      if (kind === 'sentence')
        expect(
          buildSentenceDocReferences(p)
            .get(item.id)
            ?.some((r) => r.docId === doc.id)
        ).toBe(true)
    }
  })
  it('opens every module using the stable record id after a save and rename', () => {
    const p = sample()
    const tags = EMBED_KINDS.map((kind) => {
      const candidate = embedCandidates(p, kind)[0]
      expect(candidate, kind).toBeTruthy()
      return { id: candidate.id, kind, tag: formatDocEmbed(kind, candidate.id, candidate.option) }
    })
    const first = p.lexemes[0]
    p.lexemes.push({ ...first, id: 'homograph' })
    first.lemma = 'renamed <&>'
    const reloaded = parseProject(serializeProject(p))
    const out = options(reloaded)
    for (const { kind, id, tag } of tags) {
      const hit = out.resolve(tag.slice(2, -2))
      expect(hit.target?.id, kind).toBe(id)
    }
    const tag = formatDocEmbed('lexeme', first.id)
    const html = renderDocument({ markdown: tag }, out)
    expect(html).toContain('renamed &lt;&amp;&gt;')
    reloaded.lexemes.shift()
    expect(renderDocument({ markdown: tag }, options(reloaded))).toContain('missing')
  })
  it('renders live sentences, glosses and phrases in preview, safe HTML and export', () => {
    const p = sample(),
      s = p.sentences.find((x) => x.tokens.some((t) => t.analyses[t.chosen]))!,
      phrase = p.phrasebook[0]
    s.text = 'Original *value* <img src=x onerror=hi>'
    s.translation = { zh: '原句翻译' }
    const body = formatDocEmbed('sentence', s.id) + ' ' + formatDocEmbed('phrase', phrase.id)
    const opts = options(p)
    for (const html of [
      renderDocument({ markdown: body }, opts),
      renderDocument({ format: 'html', markdown: '<p>' + body + '</p>' }, opts),
      documentHtmlPage({ title: 'Test', markdown: body }, opts)
    ]) {
      expect(html).toContain('Original *value* &lt;img')
      expect(html).not.toContain('<img')
      expect(html).toContain('原句翻译')
      expect(html).toContain('class="qe-analysis"')
      expect(html).toContain('data-kind="phrase"')
    }
    expect(renderDocument({ markdown: '`' + body + '`' }, opts)).not.toContain('data-kind=')
  })
  it('does not repeat the sentence and translation after a whole-phrase match', () => {
    const p = sample(),
      sentence = p.sentences[0],
      body = formatDocEmbed('sentence', sentence.id),
      translation = Object.values(sentence.translation).find(Boolean)!
    sentence.translation = { zh: translation }
    sentence.tokens = []
    const opts = options(p)
    const before = renderDocument({ markdown: body }, opts)
    const morph = { form: sentence.text, gloss: translation, morphemeId: null }
    sentence.tokens = [
      {
        surface: sentence.text,
        analyses: [{ lexemeId: null, slot: null, morphs: [morph] }],
        chosen: 0,
        confirmed: false
      }
    ]
    for (const format of ['markdown', 'html'] as const) {
      const after = renderDocument({ format, markdown: body }, opts)
      expect(after).not.toContain('qe-analysis')
      expect(after).toContain(translation)
    }
    expect(renderDocument({ markdown: body }, opts)).toBe(before)
    morph.gloss = translation + ' · 1'
    expect(renderDocument({ markdown: body }, opts)).toContain('qe-analysis')
    morph.gloss = translation
    morph.form += '-1'
    expect(renderDocument({ markdown: body }, opts)).toContain('qe-analysis')
  })
  it('only attaches direct hover targets to embedded words and morphemes', () => {
    const p = sample(),
      opts = options(p)
    const word = formatDocEmbed('lexeme', p.lexemes[0].id),
      morph = formatDocEmbed('morpheme', p.morphemes[0].id),
      sentence = formatDocEmbed('sentence', p.sentences[0].id)
    for (const format of ['markdown', 'html'] as const) {
      const html = renderDocument({ format, markdown: [word, morph, sentence].join(' ') }, opts)
      expect(html.match(/data-doc-word/g)).toHaveLength(2)
      expect(renderDocument({ format, markdown: sentence }, opts)).not.toContain('data-doc-word')
      expect(renderDocument({ format, markdown: '[[qon:lexeme:missing]]' }, opts)).not.toContain(
        'data-doc-word'
      )
    }
    expect(
      renderDocument(
        { markdown: '[[word]]' },
        {
          resolve: () => ({ target: { kind: 'lexeme', id: p.lexemes[0].id }, text: 'word' })
        }
      )
    ).not.toContain('data-doc-word')
  })
  it('preserves imported nested markup and links back to the exact sentence', () => {
    const p = sample(),
      s = p.sentences[0],
      l = p.lexemes[0],
      d = p.docs[0]
    d.format = 'html'
    d.markdown = `<p data-qon-ref="qon:sentence:${s.id}"><b data-qon-ref="qon:lexeme:${l.id}">Original</b> words</p>`
    const html = renderDocument(d, options(p))
    expect(html).toContain('data-kind="sentence"')
    expect(html).toContain('data-kind="lexeme"')
    expect(html.match(/data-doc-word/g)).toHaveLength(1)
    expect(html).toContain('>Original</b> words')
    expect(buildSentenceDocReferences(p).get(s.id)).toContainEqual(
      expect.objectContaining({ docId: d.id, kind: 'link' })
    )
  })
  it('compares a word at one rule or across the complete rule set without editing its test bench', () => {
    const p = sample(),
      set = p.ruleSets.find((x) => x.name === 'Proto → Aelith')!
    const original = set.testWords
    const candidate = embedCandidates(p, 'ruleSet').find(
      (x) => x.id === set.id && x.option?.rule?.includes('u > o')
    )!
    const tag = formatDocEmbed('ruleSet', set.id, { ...candidate.option, word: 'kasu' })
    const out = options(p)
    expect(renderDocument({ markdown: tag }, out)).toContain('kasu → kaso')
    expect(
      renderDocument({ markdown: formatDocEmbed('ruleSet', set.id, { word: 'θura' }) }, out)
    ).toContain('θura → tura')
    expect(set.testWords).toBe(original)
    set.text = '; added line\n' + set.text
    const after = options(p).resolve(tag.slice(2, -2))
    expect(after.target?.kind).toBe('soundRule')
    expect(after.target?.sub).toBe(
      String(set.text.split('\n').findIndex((x) => x.includes('u > o')) + 1)
    )
    set.text = set.text.replace('u > o', 'u > i')
    expect(options(p).resolve(tag.slice(2, -2)).target).toBeUndefined()
  })
  it('roundtrips punctuation in ids and rejects malformed references', () => {
    const id = 'thing:語]*|<"'
    expect(parseDocEmbed(formatDocEmbed('doc', id).slice(2, -2))?.id).toBe(id)
    expect(parseDocEmbed('qon:unknown:abc')).toBeNull()
    expect(parseDocEmbed('qon:lexeme:%ZZ')).toBeNull()
    expect(parseDocEmbed('qon:sentence:x:%7B%22word%22%3A12%7D')).toBeNull()
  })
})
