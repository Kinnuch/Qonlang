import { packWord } from '$lib/script/pack'
import { layoutScriptText } from '$lib/script/glyphMarks'
import { dictionaryHtml } from '$lib/export/dictionary'
import { toHtml } from '$lib/engine/gloss'
import { textScript } from '$lib/script/lexiconScript'
/**
 * 示例项目（examples/*.laim.json）必须能被当前版本读回，且其中的规则集给出预期结果。
 */
import { fontInkContours } from '$lib/script/glyphInk'
import { buildDrawnFont } from '$lib/script/drawnFont'
import { eraseDrawing } from '$lib/script/glyphEraser'
import { flattenContour, pointInPolygon, signedArea, type Pt } from '$lib/script/glyphGeometry'
import { describe, it, expect } from 'vitest'
import { composeSuggestions } from '$lib/engine/compose'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { parseProject } from '$lib/core/serialize'
import { compareContext, compareGroups, soundPathOfWord, wordPath } from '$lib/core/compare'
import { parseRuleText, runRules } from '$lib/engine/sca'
import { projectSoundChain, traceSoundChain } from '$lib/engine/sca/soundChain'
import { ExampleWordIndex, firstChangedExample } from '$lib/engine/sca/lexiconSample'
import { analyzeWord, languageParseOptions } from '$lib/engine/phon'
import { stressWord, transcribe } from '$lib/core/pronounce'
import { lexiconIssues } from '$lib/core/lexiconIssues'
import { lexemeStress, morphemeStress, stressForWord } from '$lib/core/stressInfo'
import { lexemeScript } from '$lib/script/render'
import { sentenceScriptText } from '$lib/script/lexiconScript'
import { groupLanguages } from '$lib/core/languageTree'
import { historyChain } from '$lib/core/history'
import { docLink } from '$lib/core/docLinks'
import { createDocEmbedResolver, parseDocEmbed } from '$lib/core/docEmbeds'
import {
  applyAdjust,
  makeContext,
  generateFormWithDiagnostics,
  paradigmSlots
} from '$lib/engine/morph'
import { localizeExampleDocs, type ExampleDocsEn } from '$lib/core/exampleDocs'
import { buildSentenceDocReferences } from '$lib/core/docReferences'
import { createLexemeGraph, collectLexemeGraph } from '$lib/core/lexemeGraph'
import { createProjectDirectoryProjection } from '$lib/core/projectDirectory'
import { lexiconTagColor } from '$lib/core/lexemeColors'

const dir = join(__dirname, '..', '..', 'examples')
const load = (name: string) => parseProject(readFileSync(join(dir, name), 'utf8'))

describe.skipIf(!existsSync(join(dir, 'Aelith.laim.json')))('example projects', () => {
  it('retains the explicit allomorph basis alongside dimension-only variants', () => {
    const project = load('Aelith.laim.json')
    const plural = project.morphemes.find((item) => item.form === '-lAr')!
    expect(plural.allomorphs.filter((a) => a.environment).map((a) => a.matchBy)).toEqual([
      'both',
      'both'
    ])
    expect(plural.allomorphs.find((a) => a.values?.length)?.matchBy).toBeUndefined()
  })

  it('ships a valid sentence embed and inline scripts in both example introductions', () => {
    for (const name of ['Aelith', 'Tsahun']) {
      const project = load(name + '.laim.json')
      const intro = project.docs.find((doc) => doc.title === '关于这个示例')!
      expect(intro.markdown).toContain(`[[qon:sentence:${project.sentences[0].id}]]`)
      expect(intro.markdown).toContain('x^2^')
      expect(intro.markdown).toContain('a~1~')
      expect(intro.css).toContain(
        name === 'Aelith' ? 'Qonlang:template=book' : 'Qonlang:template=manual'
      )
      expect(intro.markdown).toContain('批量导出')
      expect(intro.markdown).toContain('田野调查速查表')
      expect(intro.markdown).toContain('发声支持')
      for (const text of ['velanuqa', '中间态', 'U+0348']) expect(intro.markdown).toContain(text)
      expect(intro.markdown).toContain('新增并嵌入')
      const tex = project.docs.find((doc) => doc.id === 'example-latex-' + name.toLowerCase())!
      expect(tex.format).toBe('latex')
      expect(tex.markdown).toContain('\\begin{tabular}')
      expect(tex.markdown).toContain('\\end{document}')
      const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
      for (const body of [intro.markdown, en[name.toLowerCase()]['关于这个示例'].markdown]) {
        for (const tool of ['project_info', 'list_collections', 'preview_changes', 'apply_changes'])
          expect(body).toContain(tool)
        expect(body).toMatch(/自定义音位名称|custom phoneme name/i)
        expect(body).toContain('Backspace')
        expect(body).toContain('U+0348')
        expect(body).toContain('velanuqa')
        for (const item of name === 'Aelith' ? ['ansuz', 'ᚨ', 'U+16A8'] : ['k01', '⽔', 'U+2F54'])
          expect(body).toContain(item)
        expect(body).toMatch(/文件夹视图|folder view/i)
        expect(body).toMatch(/调整前后|before and after/)
        for (const text of ['dʱ', '꟱', 'Ctrl+I', 'alveolar']) expect(body).toContain(text)
        expect(body).toContain('[]{#demo-table}')
        expect(body).toContain('Alt')
        expect(body).toMatch(/预览全文|Hover over a footnote/)
        for (const id of ['1', 'side-1']) {
          expect(body.split('[^' + id + ']')).toHaveLength(3)
          expect(body).toContain('\n[^' + id + ']: ')
        }
        expect(body).toContain('](#demo-table)')
        const grammar = project.docs.find((d) => d.title === name + ' 语法概要')!
        const section = name === 'Aelith' ? 'nouns' : 'tones'
        expect(body).toContain('](qon-doc:' + grammar.id + '#' + section + ')')
        expect(grammar.markdown).toContain('{#' + section + '}')
        expect(en[name.toLowerCase()][grammar.title].markdown).toContain('{#' + section + '}')
        expect(body).toContain('| --- | :---: |')
        expect(body).not.toMatch(/<(?:table|tr|td|sup|sub)\b/i)
        expect(body).toContain('$x^2 + y^2$')
        expect(body).toContain('background-color:')
      }
    }
  })

  it('keeps two editable rectangles and renders the example cross with one solid outline', () => {
    const cross = load('Aelith.laim.json')
      .languages.flatMap((lang) => lang.scripts)
      .flatMap((script) => script.glyphs)
      .find((glyph) => glyph.id === 'example-cross-ink')!
    expect(cross.drawing?.contours).toHaveLength(2)
    expect(fontInkContours(cross.drawing!)).toHaveLength(1)
  })

  it('looks up the attested outcomes and sources of Aelith sounds across the classical stage', () => {
    const rs = load('Aelith.laim.json').ruleSets.find((item) => item.name === 'Proto → Aelith')!
    const words = rs.testWords.trim().split(/\s+/)
    const trace = traceSoundChain(
      parseRuleText(rs.text),
      words.map((word) => ({ id: word, word }))
    )
    const ends = ['祖语', '现代语'].map(
      (name) => trace.stages.find((stage) => stage.name === name)!.id
    )
    const graph = projectSoundChain(trace, ends)
    const witnesses = (from: string, to: string) =>
      graph.edges
        .find((edge) => edge.from === from && edge.to === to)
        ?.evidence.map((item) => item.word)
    expect(witnesses('th', 't')).toContain('θura')
    expect(witnesses('th', 's')).toContain('metha')
    expect(witnesses('t', 't')).toContain('teli')
    expect(witnesses('i', 'i')).toContain('ilen')
  })

  it('maps the Aelith mark exercise without changing the text and keeps its layout on HTML export', () => {
    const project = load('Aelith.laim.json')
    const language = project.languages.find((item) => item.name === 'Aelith')!
    const script = language.scripts.find((item) => item.name === 'Aelith 刻文')!
    const word = project.lexemes.find((item) => item.languageId === language.id)!
    const text = lexemeScript(language, script, { ...word, lemma: 'ka↑↓', scriptForms: {} })
    expect(text).toBe('ᚲᚨ˙ˍ')
    const parts = layoutScriptText(script, text)!
    expect(parts.map((p) => p.base)).toEqual(['ᚲ', 'ᚨ'])
    expect(parts[0].gapAfter).toBeCloseTo(-0.08)
    for (const sample of ['ke', 'ki']) {
      const groupText = lexemeScript(language, script, { ...word, lemma: sample, scriptForms: {} })
      expect(layoutScriptText(script, groupText)![0].gapAfter).toBeCloseTo(-0.02)
    }
    expect(parts[1].marks.map((m) => m.position)).toEqual(['above', 'below'])
    const line = {
      scripts: [{ scriptId: script.id, name: script.name, text }],
      words: [],
      extra: [],
      translation: ''
    }
    project.settings.readingLineHeight = 1.85
    expect(toHtml(line, project)).toContain('data-script-text')
    expect(toHtml(line, project)).toContain('line-height:1.85')
    expect(toHtml(line)).toContain(text)
    word.scriptForms[script.id] = text
    const dictionary = dictionaryHtml(project, language, {
      title: 'Spacing',
      glossLangs: ['en'],
      includeForms: false,
      includeEtymology: false,
      includeScript: true,
      includeNotes: false,
      groupByInitial: false
    })
    expect(dictionary).toContain('data-script-mark="above"')
    expect(dictionary).toContain('data-script-mark="below"')
    expect(dictionary).toContain('line-height: 1.85')
  })

  it('reproduces the optional packing exercise on a copy of the public Tsahun data', () => {
    const p = load('Tsahun.laim.json')
    const lang = p.languages[0]
    const script = lang.scripts.find((sc) => sc.name === 'Tsahun 音节文字')!
    for (const value of ['la/ak', 'lo/kam', 'le/am', 'lu/map', 'li/mip', 'ko/em']) {
      const glyph = script.glyphs.find((g) => g.value === value.split('/')[0])!
      glyph.value = value
    }
    const packing = script.packing!
    const spell = (text: string) => packWord(lang, script, text)
    packing.leftToRight = true
    expect(spell('akamo')).toEqual(['ak', 'am', 'o'])
    packing.clusterReadings = 'map mip'
    expect(spell('ump')).toEqual(['u', 'map', '°'])
    expect(spell('imp')).toEqual(['i', 'mip', '°'])
    packing.borrowSyllableVowel = true
    packing.noninitialLetterMap = 'h=k'
    expect(spell('neh')).toEqual(['ne', 'ke', '°'])
    packing.preclusterVowels = 'i=e'
    expect(spell('imp')).toEqual(['em', 'pa', '°'])
    expect(p.docs.find((doc) => doc.title === '关于这个示例')?.markdown).toContain('em-pa-°')
  })
  it('Tsahun 的问号及有固定写法的复数保留各自字形', () => {
    const p = load('Tsahun.laim.json'),
      lang = p.languages[0]
    const script = lang.scripts.find((sc) => sc.name === 'Tsahun 音节文字')!
    const glyph = script.glyphs.find((g) => g.value === 'lu')!.char
    expect(textScript(p, lang, script, 'lun35?')).toBe(glyph + '？')
    expect(textScript(p, lang, script, 'lun35lun35?')).toBe(glyph + '々？')
  })

  it('可在公开示例中查看祖语来源、双向反义关系、其他类型语素和构形适用语言', () => {
    const ae = load('Aelith.laim.json'),
      ts = load('Tsahun.laim.json')
    const language = ae.languages.find((l) => l.name === 'Aelith')!
    const child = ae.lexemes.find((w) => w.languageId === language.id && w.lemma === 'ilen')!
    expect(child.etymology.type).toBe('inherited')
    expect(
      child.etymology.sources.some(
        (s) =>
          s.kind === 'morpheme' &&
          ae.morphemes.some((m) => m.id === s.id && m.languageId === language.parentId)
      )
    ).toBe(true)
    const come = ae.lexemes.find((w) => w.lemma === 'kel-')!,
      go = ae.lexemes.find((w) => w.lemma === 'git-')!
    expect(come.relations).toContainEqual({ kind: 'antonym', lexemeId: go.id })
    expect(go.relations).toContainEqual({ kind: 'antonym', lexemeId: come.id })
    expect(ae.paradigms.find((p) => p.name.zh === '名词')?.languageId).toBe(language.id)
    expect(ts.morphemes.find((m) => m.form === 'lun35' && m.gloss === 'CLF')?.type).toBe('other')
    expect(ts.paradigms.find((p) => p.name.zh === '名词（重叠复数）')?.languageId).toBe(
      ts.languages[0].id
    )
  })

  it.each([
    ['Aelith', 'kaso'],
    ['Tsahun', 'tsa55']
  ])('%s has editable tag and part-of-speech colors on an existing entry', (name, lemma) => {
    const p = load(name + '.laim.json'),
      word = p.lexemes.find((word) => word.lemma === lemma)!,
      pos = p.posList.find((pos) => pos.id === word.posId)!
    expect(word.tags.length).toBeGreaterThan(0)
    expect(lexiconTagColor(p, word.tags[0])).toBe('#b4d8cb')
    expect(pos.color).toBe('#c4cfee')
    expect(p.docs.find((doc) => doc.title === '关于这个示例')!.markdown).toContain('徽章颜色')
  })
  it.each([
    ['Aelith', 21],
    ['Tsahun', 19]
  ] as const)(
    '%s counts all three record kinds in folder ancestors and the separate project root',
    (name, total) => {
      const p = load(name + '.laim.json'),
        projection = createProjectDirectoryProjection(p),
        practice = projection.byId.get('example-practice')!,
        excerpts = projection.byId.get('example-excerpts')!,
        defaultFolder = projection.byId.get('')!
      expect(excerpts).toMatchObject({ directCount: 3, count: 3 })
      expect(practice).toMatchObject({ directCount: 0, count: 3, depth: 0 })
      expect(excerpts.ancestors).toEqual(['example-practice'])
      expect(projection.byId.get('example-review')!.ancestors).toEqual([
        'example-practice',
        'example-excerpts'
      ])
      expect(projection.byId.get('example-review')!.count).toBe(0)
      for (const records of [p.sentences, p.phrasebook, p.docs])
        expect(records.filter((record) => record.folderId === excerpts.id)).toHaveLength(1)
      expect(projection.rootCount).toBe(total)
      expect(defaultFolder).toMatchObject({
        directCount: total - 3,
        count: total - 3,
        ancestors: []
      })
      expect(projection.rootCount).toBe(p.sentences.length + p.phrasebook.length + p.docs.length)
      const shared = p.docs.find((doc) => doc.id === 'example-shared-workspace')!
      expect(shared.markdown).toContain('根目录下「练习」的数量包含「摘录」')
      const about = p.docs.find((doc) => doc.title === '关于这个示例')!
      expect(about.markdown).toContain('新增复合词')
      expect(about.markdown).toContain('连接调整')
      expect(about.markdown).toContain('增加步骤')
      expect(about.markdown).toContain('自定义微调')
      expect(about.markdown).toContain('行号配对')
      const taggedMorpheme = p.morphemes.find(
        (m) => m.languageId === p.settings.defaultLanguageId && m.tags.length
      )!
      expect(p.settings.lexiconTagColors?.[taggedMorpheme.tags[0]]).toBe('#c9d9ba')
      expect(p.settings.morphemeTypeColors?.[taggedMorpheme.type]).toBe('#bed2e3')
      expect(about.markdown).toContain(name === 'Aelith' ? 'teli 和 kaso' : 'tsa55 和 wa55')
      const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
      localizeExampleDocs(p, name === 'Aelith' ? 'aelith' : 'tsahun', en, 'en')
      expect(shared.markdown).toContain('root directory')
      expect(about.markdown).toContain('Add compound')
      expect(about.markdown).toContain('join adjustments')
      expect(about.markdown).toContain('custom tweak')
      expect(about.markdown).toContain('row numbers')
      expect(p.docs.find((doc) => doc.title === 'About this example')!.markdown).toContain(
        'badge colour'
      )
    }
  )
  it.each(['Aelith', 'Tsahun'])(
    '%s includes reusable drawing exercises and a corpus folder',
    (name) => {
      const p = load(name + '.laim.json')
      const language = p.languages.find((l) => l.id === p.settings.defaultLanguageId)!
      expect(
        language.scripts[0].components?.[0].drawing.contours?.[0].cmds.some((cmd) => cmd[0] === 'C')
      ).toBe(true)
      expect(p.glyphEditor?.presets[0].settings.snap).toBe(true)
      expect(p.folders?.find((f) => f.id === 'example-review')?.parentId).toBe('example-excerpts')
      expect(p.folders?.find((f) => f.id === 'example-doc-examples')?.parentId).toBe(
        'example-notes'
      )
      for (const records of [p.docs, p.sentences, p.phrasebook]) {
        expect(records.some((record) => record.folderId === 'example-excerpts')).toBe(true)
        expect(records.some((record) => !record.folderId)).toBe(true)
      }
      expect(
        language.scripts[0].components?.find((c) => c.id === 'example-smooth-pen')?.drawing
          .strokes[0].nodes?.[1].smooth
      ).toBe(true)
    }
  )
  it.each([
    ['Aelith', 've', '和', 'and'],
    ['Tsahun', 'mo35', '否定', 'negation']
  ])('%s has distinct candidate records for the workbench bin tutorial', (name, form, zh, en) => {
    const p = load(name + '.laim.json')
    const lang = p.languages.find((l) => l.name === name)!
    for (const [locale, gloss] of [
      ['zh', zh],
      ['en', en]
    ]) {
      const { candidates } = composeSuggestions(p, lang.id, gloss, [locale])
      const matches = candidates.filter(
        (c) => c.surface === form && c.at === 0 && c.end === gloss.length
      )
      expect(matches.some((c) => c.lexemeId)).toBe(true)
      expect(matches.some((c) => c.morphemeId)).toBe(true)
    }
    expect(p.docs.find((d) => d.title === '关于这个示例')!.markdown).toContain('垃圾桶')
  })

  it('teaches separate letter jumps and ending order with existing Aelith entries', () => {
    const p = load('Aelith.laim.json'),
      lang = p.languages.find((l) => l.name === 'Aelith')!,
      about = p.docs.find((d) => d.id === 'd48b00eb-e7f1-4865-92c5-0f7491ff36bc')!
    expect(
      p.lexemes.filter(
        (word) => word.languageId === lang.id && ['kaso', 'telikaso'].includes(word.lemma)
      )
    ).toHaveLength(2)
    expect(about.markdown).toContain('词库：字母跳转与词尾排序')
    expect(about.markdown).toContain('勾选框决定哪些字母分组显示')
    expect(about.markdown).toContain('按尾字母排序')
    expect(about.markdown).toContain('关系图：沿现有数据展开四层网络')
    const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
    localizeExampleDocs(p, 'aelith', en, 'en')
    expect(p.docs.find((d) => d.id === about.id)!.markdown).toContain(
      'Lexicon: letter jumps and ending order'
    )
    expect(p.docs.find((d) => d.id === about.id)!.markdown).toContain(
      'A four-level network from existing records'
    )
  })
  it('teaches a verifiable four-hop network using only the existing public Aelith records', () => {
    const p = load('Aelith.laim.json'),
      ae = p.languages.find((l) => l.name === 'Aelith')!,
      proto = p.languages.find((l) => l.name === 'Proto-Aelith')!,
      kaso = p.lexemes.find((l) => l.languageId === ae.id && l.lemma === 'kaso')!,
      mill = p.lexemes.find((l) => l.languageId === ae.id && l.lemma === 'telikaso')!,
      water = p.lexemes.find((l) => l.languageId === ae.id && l.lemma === 'teli')!,
      root = p.morphemes.find((m) => m.languageId === proto.id && m.form === 'teli')!,
      model = createLexemeGraph(p, ['zh', 'en'])
    const one = collectLexemeGraph(model, 'l:' + kaso.id, { depth: 1 }),
      four = collectLexemeGraph(model, 'l:' + kaso.id, { depth: 4 })
    const external = [...model.nodes.values()].find(
      (node) =>
        node.kind === 'external' && node.label === '*telie' && node.languageLabel === 'Pre-Aelith'
    )!
    expect(external).toBeTruthy()
    expect(one.byKey.has(external.key)).toBe(false)
    expect(four.byKey.has(external.key)).toBe(true)
    expect(four.nodes.length).toBeGreaterThan(one.nodes.length)
    expect(four.truncated).toBe(false)
    const path = ['l:' + kaso.id, 'l:' + mill.id, 'l:' + water.id, 'm:' + root.id, external.key]
    for (let i = 0; i + 1 < path.length; i++)
      expect(model.linksOf(path[i]).some((link) => link.node.key === path[i + 1])).toBe(true)
    const directions = [
      [path[0], path[1]],
      [path[2], path[1]],
      [path[3], path[2]],
      [path[4], path[3]]
    ]
    for (const [from, to] of directions)
      expect(four.edges.some((edge) => edge.from === from && edge.to === to && edge.directed)).toBe(
        true
      )
    const about = p.docs.find((doc) => doc.title === '关于这个示例')!
    expect(about.markdown).toContain('关系图：沿现有数据展开四层网络')
    expect(about.markdown).toContain('显示节点间的交叉连线')
    const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
    localizeExampleDocs(p, 'aelith', en, 'en')
    expect(p.docs.find((doc) => doc.id === about.id)!.markdown).toContain(
      'A four-level network from existing records'
    )
  })
  it('offers the attested Aelith locative and the noun filling its gloss frame', () => {
    const p = load('Aelith.laim.json'),
      lang = p.languages.find((l) => l.name === 'Aelith')!
    const { candidates, gaps } = composeSuggestions(p, lang.id, '在房子里', ['zh', 'en'])
    expect(candidates.map((c) => c.surface)).toEqual(expect.arrayContaining(['-dA', 'kaso']))
    expect(gaps).toEqual([])
  })
  it('can erase just one edge of the hand-drawn punctuation in Aelith', () => {
    const example = load('Aelith.laim.json')
    const glyph = example.languages
      .flatMap((l) => l.scripts.flatMap((s) => s.glyphs))
      .find((g) => g.name === '刻痕句读')!
    const original = glyph.drawing!
    const edited = eraseDrawing(original, [[420, 370]], 42)
    const rings = (edited.contours ?? []).map((c) => flattenContour(c))
    const filled = (p: Pt) =>
      rings.reduce((n, r) => n + (pointInPolygon(p, r) ? Math.sign(signedArea(r)) : 0), 0) !== 0
    expect(filled([420, 370])).toBe(false)
    expect(filled([280, 230])).toBe(true)
    expect(edited.advance).toBe(original.advance)
    expect(original.strokes[0].points).toHaveLength(5)
  })
  it('opens Aelith’s HTML reference from its corpus sentence and groups Tsahun’s tone changes', () => {
    const ae = load('Aelith.laim.json')
    const sentence = ae.sentences.find((s) => s.text === 'ilenler kasoda jatdu.')!
    const doc = ae.docs.find((d) => d.title === '位格例句')!
    expect(doc.format).toBe('html')
    expect(buildSentenceDocReferences(ae).get(sentence.id)).toContainEqual(
      expect.objectContaining({ docId: doc.id, kind: 'link' })
    )
    const ts = load('Tsahun.laim.json')
    const source = ts.languages[0].orthographies[0].rulesToIpa
    expect(source).toContain('-( 数字调\n21 > ˨˩\n[51 33] > [˥˩.˧]\n-)')
    const options = languageParseOptions(ts.languages[0], ts)
    const current = parseRuleText(source, options)
    const prior = parseRuleText(source.replace('-( 数字调\n', '').replace('\n-)', ''), options)
    for (const l of ts.lexemes)
      expect(runRules(current, l.lemma).output).toBe(runRules(prior, l.lemma).output)
  })
  it('keeps harmony notes outside the derivation and reads capitalized Tsahun spellings', () => {
    const aelith = load('Aelith.laim.json')
    const text = aelith.ruleSets.find((set) => set.name === '元音和谐')!.text
    const program = parseRuleText(text)
    expect(
      program.lines.some((line) => line.kind === 'comment' && line.raw.includes('下一行记录结果'))
    ).toBe(true)
    expect(runRules(program, 'nöl¢dA').output).toBe('nölde')
    const tsahun = load('Tsahun.laim.json').languages[0]
    const orthography = tsahun.orthographies.find((o) => o.isPrimary) ?? tsahun.orthographies[0]
    const lower = transcribe(tsahun, orthography, 'tsang55')
    expect(lower).toBeTruthy()
    expect(transcribe(tsahun, orthography, 'TSANG55')).toBe(lower)
  })

  it('Aelith loads and its vowel-harmony rules resolve suffix archiphonemes', () => {
    const p = load('Aelith.laim.json')
    // 祖语 + 现代语 + 姊妹语；词条、语素、构形都要够示范用
    expect(p.languages).toHaveLength(3)
    expect(p.lexemes.length).toBeGreaterThan(20)
    expect(p.morphemes.some((m) => m.type === 'clitic')).toBe(true)
    expect(p.morphemes.some((m) => m.type === 'circumfix')).toBe(true)
    expect(p.paradigms.length).toBeGreaterThan(3)
    // 每一种流水线步骤都出现过一次
    const kinds = new Set(
      p.paradigms.flatMap((x) =>
        Object.values(x.generators).flatMap((g) =>
          g.kind === 'pipeline' ? g.steps.map((st) => st.kind) : []
        )
      )
    )
    expect([...kinds].sort()).toEqual([
      'adjust',
      'circumfix',
      'infix',
      'paradigm',
      'pattern',
      'prefix',
      'reduplication',
      'sca',
      'suffix'
    ])
    // 例句都认得出来，只有故意没进词库的人名 Mira 留着「没有找到」
    expect(p.sentences.length).toBeGreaterThan(3)
    const open = p.sentences.flatMap((s) =>
      s.tokens.filter((t) => !t.confirmed).map((t) => t.surface)
    )
    expect(open).toEqual(['Mira'])
    // 作用于所有词的连读浊化：dovar 反推成 tovar
    const tovar = p.lexemes.find((l) => l.lemma === 'tovar')!
    const dovar = p.sentences.flatMap((s) => s.tokens).find((t) => t.surface === 'dovar')!
    expect(dovar.analyses[dovar.chosen].lexemeId).toBe(tovar.id)
    // 「连读浊化」的微调里现写了一对音类，这一步的规则认得它们
    const sandhiSteps = p.paradigms
      .filter((x) => x.appliesToAll)
      .flatMap((x) => Object.values(x.generators))
      .flatMap((g) => (g.kind === 'pipeline' ? g.steps : []))
    const sandhiText = sandhiSteps.find((st) => st.kind === 'adjust')?.text ?? ''
    expect(sandhiText).toContain('{清塞}=p t k')
    const aeCtx = makeContext(
      p,
      p.languages.find((l) => l.name === 'Aelith')!
    )
    expect(applyAdjust(aeCtx, 'tovar', sandhiText, [], '微调')).toBe('dovar')
    expect(applyAdjust(aeCtx, 'kaso', sandhiText, [], '微调')).toBe('gaso')
    // 原文里的标点照原样留着，不算词
    expect(p.sentences[0].text).toBe('ilenler kasoda jatdu.')
    expect(p.sentences[0].tokens.map((t) => t.surface)).toEqual(['ilenler', 'kasoda', 'jatdu'])
    // 两个词连写再带格缀，没写分隔符也切得开
    const compound = p.sentences.flatMap((s) => s.tokens).find((t) => t.surface === 'ilenkasoda')!
    expect(compound.analyses[compound.chosen].morphs.map((m) => m.form)).toEqual(['ilen', 'kasoda'])
    expect(p.paradigms.some((x) => x.appliesToAll)).toBe(true)
    // 复合词类与义项的词类、一个义项几个语域、基础变体改名、检视器模块
    const kara = p.lexemes.find((l) => l.lemma === 'kara')!
    expect(p.posList.find((x) => x.id === kara.posId)?.components).toHaveLength(2)
    expect(new Set(kara.senses.map((s) => s.posId)).size).toBe(2)
    expect(p.lexemes.some((l) => l.senses.some((s) => s.registers.length > 1))).toBe(true)
    expect(p.paradigms.find((x) => x.variants.length)?.baseVariantName).toBe('书面')
    // 一个词类绑几个构形：「动词」默认变位法一，tur- 在词条里挑了变位法二（过去时 -tI）
    const verbPos = p.posList.find((x) => x.name.zh === '动词')!
    expect(verbPos.extraParadigmIds).toHaveLength(2)
    const surfaces = (lemma: string): string[] =>
      Object.values(p.lexemes.find((l) => l.lemma === lemma)!.forms).map((f) => f.surface)
    expect(p.lexemes.find((l) => l.lemma === 'tur-')!.paradigmId).toBe(verbPos.extraParadigmIds![0])
    expect(surfaces('tur-')).toContain('turtim')
    expect(surfaces('sör-')).toContain('sördüm')
    // 按条件换字母：与格 ¢{阴:g|k}A，阴性 sila / vene 用 g，阳性 kaso 用 k
    // 构形套构形 + 一个词条几个构形：sör- 另外加了「动名词」，-mAk 之后套进名词的格
    const sor = p.lexemes.find((l) => l.lemma === 'sör-')!
    expect(sor.extraParadigms).toHaveLength(1)
    expect(surfaces('sör-')).toEqual(expect.arrayContaining(['sörmek', 'sörmekde']))
    // 从构形生成的词条：词源是派生、来源与关系挂 sör-
    const sormek = p.lexemes.find((l) => l.lemma === 'sörmek')!
    expect(sormek.etymology).toMatchObject({
      type: 'derivation',
      sources: [{ kind: 'lexeme', id: sor.id }],
      notes: '动名词 · 主格'
    })
    expect(sormek.relations).toEqual([{ kind: 'derivation', lexemeId: sor.id }])
    // 手写的字形：有笔画，字符是私用区码位，能做成字体
    const runes = p.languages
      .flatMap((l) => l.scripts)
      .find((s) => s.glyphs.some((g) => g.drawing))!
    const drawn = runes.glyphs.find((g) => g.drawing)!
    expect(drawn.char.codePointAt(0)).toBeGreaterThanOrEqual(0xe000)
    expect(buildDrawnFont(runes, 'x')).not.toBeNull()
    expect(surfaces('sila')).toContain('silaga')
    expect(surfaces('sila')).not.toContain('silaka')
    expect(surfaces('vene')).toContain('venege')
    expect(surfaces('kaso')).toContain('kasoka')
    expect(p.customFields.map((f) => f.name.zh)).toEqual(['文化注释', '刻文异体'])
    // 维度按词类限定：「级与派生」只给形容词
    const degree = p.categories.find((c) => c.name.zh === '级与派生')!
    expect(degree.posIds).toHaveLength(1)
    expect(p.categories.find((c) => c.name.zh === '和谐类')?.posIds).toBeUndefined()
    const kaso = p.lexemes.find((l) => l.lemma === 'kaso')!
    expect(Object.keys(kaso.custom ?? {})).toHaveLength(2)
    const rs = p.ruleSets.find((r) => r.name === '元音和谐')!
    const prog = parseRuleText(rs.text)
    expect(prog.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const out = (w: string): string => runRules(prog, w).output
    expect(out('kaso¢lAr¢Ŭm')).toBe('kasolarum')
    expect(out('nöl¢dA')).toBe('nölde')
    expect(out('ilen¢lAr¢kA')).toBe('ilenlerke')
    expect(out('sör¢mA¢dU¢Ŭm')).toBe('sörmedüm')
    expect(out('kel¢dU¢sAn')).toBe('keldüsen')
    expect(out('teli¢Ŭm')).toBe('telim')
    // 祖语到现代语：两路规则与两个排除，推出来的就是词库里的现代形式
    const protoRs = p.ruleSets.find((r) => r.name === 'Proto → Aelith')!
    const proto = parseRuleText(protoRs.text)
    expect(proto.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const evolve = (w: string): string => runRules(proto, w).output
    expect(['kasu', 'nol', 'sor', 'teli', 'θura', 'metha', 'taku'].map(evolve)).toEqual([
      'kaso',
      'nöl',
      'sör',
      'teli',
      'tura',
      'mesa',
      'taku'
    ])
    const rules = proto.steps.filter((s) => s.kind === 'rule')
    expect(rules.some((r) => r.kind === 'rule' && r.branches)).toBe(true)
    expect(rules.some((r) => r.kind === 'rule' && r.exceptions.length === 2)).toBe(true)
  })

  it('Aelith：特征、重音规则、音节边界 σ，正字法转出来的音标带重音，缺释义的词条', () => {
    const p = load('Aelith.laim.json')
    const L = p.languages.find((l) => l.name === 'Aelith')!
    const rs = p.ruleSets.find((r) => r.name === '书面语 → 口语')!
    const prog = parseRuleText(rs.text, languageParseOptions(L, p))
    expect(prog.diagnostics).toEqual([])
    expect(prog.lines.filter((l) => l.kind === 'feature')).toHaveLength(3)
    expect(prog.hasStress).toBe(true)
    const run = (w: string) => runRules(prog, w)
    expect(run('biz').output).toBe('ˈbis')
    expect(run('sepe').output).toBe('ˈsepə')
    expect(run('sörmek').stages.map((x) => x.form)).toEqual(['ˈsörmek', 'ˈsörmək'])
    expect(run('kamsa').output).toBe('ˈkãmsa')
    // 应急音类按位置对应：[r.r] 的两个 r 分别对上 t、d。
    expect(run('kasoda').output).toBe('ˈkasora')
    expect(run('kata').output).toBe('ˈkara')
    expect(transcribe(L, L.orthographies[0], 'sörmek')).toBe('ˈsørmek')
    expect(analyzeWord(L, 'ˈsørmek').text).toBe('ˈsør.mek')
    // 对重音影响：测试台敲的词对上词条时带上词类与特殊重音——代词不重读，telikaso 重读 ka
    const bench = (w: string) => runRules(prog, w, { word: stressForWord(p, L.id, w) }).output
    expect(bench('biz')).toBe('bis')
    expect(bench('sen')).toBe('sən')
    expect(bench('telikaso')).toBe('təliˈkaso')
    const pron = (w: string) =>
      p.lexemes.find((x) => x.lemma === w)!.pronunciations[L.orthographies[0].id]?.ipa
    expect(pron('men')).toBe('men')
    expect(pron('telikaso')).toBe('teliˈkaso')
    expect(pron('sepe')).toBe('ˈsepe')
    expect(
      morphemeStress(
        p,
        p.morphemes.find((m) => m.form === '=mU')!
      )
    ).toEqual({ stress: 0 })
    // 姊妹语 Merun 的自定义重音规则
    const S = p.languages.find((l) => l.name === 'Merun')!
    expect(S.prosody.stressPosition).toBe('custom')
    expect(stressWord(S, 'hasta')).toBe('ˈhasta')
    expect(stressWord(S, 'hasu')).toBe('haˈsu')
    const hara = p.lexemes.find((l) => l.lemma === 'hara')!
    expect(stressWord(S, 'hara')).toBe('haˈra')
    expect(stressWord(S, 'hara', lexemeStress(p, hara))).toBe('ˈhara')
    // vesa 故意没写释义：词库底栏的问题统计里有它
    const vesa = p.lexemes.find((l) => l.lemma === 'vesa')!
    expect(lexiconIssues(p.lexemes).some((x) => x.lexemeId === vesa.id)).toBe(true)
  })

  it('示例里的应急音类保留原映射，并能从现有词库找到实际变化的示例', () => {
    const aelith = load('Aelith.laim.json')
    const ae = aelith.languages.find((l) => l.name === 'Aelith')!
    const spoken = aelith.ruleSets.find((r) => r.name === '书面语 → 口语')!
    const options = languageParseOptions(ae, aelith)
    const current = parseRuleText(spoken.text, options)
    const previous = parseRuleText(
      spoken.text.replace('[t d] > [r.r] / V_V', '{齿塞} > {闪音} / V_V'),
      options
    )
    const flap = current.steps.find((r) => r.kind === 'rule' && r.target === '[t d]')!
    expect(flap.kind === 'rule' && flap.targetClass?.members).toEqual(['t', 'd'])
    for (const word of spoken.testWords.split(/\s+/).filter(Boolean)) {
      expect(runRules(current, word).output, word).toBe(runRules(previous, word).output)
    }

    const tsahun = load('Tsahun.laim.json')
    const ts = tsahun.languages[0]
    const rom = ts.orthographies[0]
    const program = parseRuleText(rom.rulesToIpa, languageParseOptions(ts, tsahun))
    const tones = program.steps.find((r) => r.kind === 'rule' && r.target === '[51 33]')!
    expect(tones.kind === 'rule' && tones.targetClass?.members).toEqual(['51', '33'])
    const oldRom = {
      ...rom,
      rulesToIpa: rom.rulesToIpa.replace('[51 33] > [˥˩.˧]', '51 > ˥˩\n33 > ˧')
    }
    // 包括非规范数字串，合并末尾两条不应改变先前规则的优先级。
    const boundaries = ['355', '5551', '5133', '3351', '5331', '55133', '3533', '2151']
    const storedWords = tsahun.lexemes.flatMap((l) => [
      l.lemma,
      ...Object.values(l.forms).map((f) => f.surface)
    ])
    for (const word of [...storedWords, ...boundaries]) {
      expect(transcribe(ts, rom, word), word).toBe(transcribe(ts, oldRom, word))
    }
    expect(transcribe(ts, rom, 'kwe51')).toBe('kwe˥˩')
    expect(transcribe(ts, rom, 'mek33')).toBe('mek˧')
    expect(transcribe(ts, rom, 'lun35lun35')).toBe('lun˧lun˧˥')

    const index = new ExampleWordIndex(tsahun.lexemes, ts.id, 'spelling')
    let offset = 0
    for (;;) {
      const batch = index.batch(offset)
      const hit = firstChangedExample(
        program,
        tones as Extract<typeof tones, { kind: 'rule' }>,
        batch.words
      )
      if (hit) {
        expect(tsahun.lexemes.some((l) => l.lemma === hit.lemma)).toBe(true)
        expect(hit.after).not.toBe(hit.sample)
        break
      }
      expect(batch.done).toBe(false)
      offset += batch.words.length
    }
  })

  it('Aelith 的姊妹语 Merun：同一个词根的同源词能在关系图里对比', () => {
    const p = load('Aelith.laim.json')
    const merunRs = p.ruleSets.find((r) => r.name === 'Proto → Merun')!
    const prog = parseRuleText(merunRs.text)
    expect(prog.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const merun = p.languages.find((l) => l.name === 'Merun')!
    const words = p.lexemes.filter((l) => l.languageId === merun.id)
    // 词库里的 Merun 词都是这套规则从祖语词根推出来的
    for (const w of words) {
      const src = w.etymology.sources[0]
      const root = p.morphemes.find((m) => src.kind === 'morpheme' && m.id === src.id)!
      expect(runRules(prog, root.form).output).toBe(w.lemma.replace(/-$/, ''))
    }
    const kaso = p.lexemes.find((l) => l.lemma === 'kaso')!
    const ctx = compareContext(p, p.settings.glossLanguages)
    const groups = compareGroups(ctx, kaso)
    const cognates = groups[0]
    expect(cognates.languageCount).toBeGreaterThan(1)
    expect(cognates.lexemes.map((l) => l.lemma)).toEqual(
      expect.arrayContaining(['kaso', 'hasu', 'kasolu', 'telikaso'])
    )
    const hasu = cognates.lexemes.find((l) => l.lemma === 'hasu')!
    const sound = soundPathOfWord(ctx, new Map(), hasu, wordPath(ctx, hasu, cognates.root.key))
    expect(sound?.path.ruleSetName).toBe('Proto → Merun')
    expect(sound?.path.matches).toBe(true)
    // 同一语言里由 kaso 派生、复合的词自成一组，构成各不相同
    const derived = groups.find((g) => g.root.key === `l:${kaso.id}`)!
    expect(derived.lexemes.map((l) => l.lemma).sort()).toEqual(['kasolu', 'telikaso'])
  })

  it('Aelith 的语法概要：文档里各种写法的链接都链得到东西', () => {
    const p = load('Aelith.laim.json')
    const doc = p.docs.find((d) => d.title === 'Aelith 语法概要')!
    const links = [...doc.markdown.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1])
    // 中文前缀、英文前缀、`#` 指到里面一条、`|` 改显示文字，各来一个
    expect(links).toEqual(
      expect.arrayContaining([
        'kaso',
        '语素:-lAr',
        'morpheme:-dA',
        '音变:Proto → Aelith#现代语',
        '构形:名词#单数.位格|名词 · 单数位格'
      ])
    )
    const acc = p.morphemes.find((m) => m.form === '-(U)m' && m.gloss === 'ACC')!
    expect(links).toContain('qon:morpheme:' + acc.id)
    const resolve = createDocEmbedResolver(p, doc.languageId)
    const kinds = new Set(
      links.map((raw) => {
        const embed = parseDocEmbed(raw)
        if (embed) {
          const target = resolve(embed)?.target
          expect(target?.id, raw).toBe(acc.id)
          return target!.kind
        }
        const hit = docLink(p, raw, doc.languageId).hit
        expect(hit, raw).not.toBeNull()
        expect(hit!.subMissing, raw).toBe(false)
        return hit!.kind
      })
    )
    expect([...kinds].sort()).toEqual([
      'language',
      'lexeme',
      'morpheme',
      'paradigm',
      'ruleSet',
      'script'
    ])
    expect(docLink(p, '音变:Proto → Aelith#现代语').hit!.subLabel).toBe('现代语')
    expect(docLink(p, '构形:名词#单数.位格').hit!.subLabel).toBe('单数.位格')
  })

  it('Aelith：语系节点、历时阶段与历史形式链、槽位继承与影响发音', () => {
    const p = load('Aelith.laim.json')
    const fam = p.languageGroups?.[0]
    expect(fam?.level).toBe('family')
    expect(groupLanguages(p, fam!.id).map((l) => l.name)).toEqual([
      'Proto-Aelith',
      'Aelith',
      'Merun'
    ])
    const ae = p.languages.find((l) => l.name === 'Aelith')!
    expect(ae.stages?.map((s) => s.abbr)).toEqual(['CAe', 'Ae'])
    const kaso = p.lexemes.find((l) => l.lemma === 'kaso')!
    expect(historyChain(p, kaso)?.steps.map((s) => `${s.label} ${s.form}`)).toEqual([
      'PAe kasu',
      'CAe kaso',
      'Ae kaso'
    ])
    const nöl = p.lexemes.find((l) => l.lemma === 'nöl')!
    expect(historyChain(p, nöl)?.steps.map((s) => s.form)).toEqual(['nol', 'nol', 'nöl'])
    // 复数的格继承复数主格；位格的发音流水线：kasoda 读 ˈkasoða
    const noun = p.paradigms.find((x) => x.name.zh === '名词')!
    expect(
      Object.values(noun.generators).filter((g) => g.kind === 'pipeline' && g.base)
    ).toHaveLength(2)
    // 复数的与格自己拼复数：复数标记在与格前用异体形 -lAn
    expect(kaso.forms['复数.与格'].surface).toBe('kasolanka')
    // 第三人称那几格不写，接着「极性-时」两个维度的槽位往下变（简洁模式）
    const verb = p.paradigms.find((x) => x.name.zh === '动词（变位法一）')!
    const jat = p.lexemes.find((l) => l.lemma === 'jat-')!
    expect(jat.forms['肯定.现在'].surface).toBe('jat')
    expect(jat.forms['肯定.现在.第三人称'].surface).toBe('jat')
    expect(Object.keys(verb.generators).some((k) => k.split('|').length === 2)).toBe(true)
    expect(kaso.forms['单数.位格']).toMatchObject({ surface: 'kasoda', ipa: 'ˈkasoða' })
    expect(kaso.forms['复数.位格'].surface).toBe('kasolarda')
    // 收藏与记号
    expect(p.lexemes.filter((l) => l.favorite).map((l) => l.lemma)).toEqual(['kaso', 'nöl', 'sila'])
    expect(p.lexemes.filter((l) => l.marked).map((l) => l.lemma)).toEqual(['kaso', 'kel-'])
  })

  it('Tsahun loads with tones, two orthographies, packing and reduplication', () => {
    const p = load('Tsahun.laim.json')
    const L = p.languages[0]
    expect(L.orthographies[0].phonemeRules?.toIpa).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: 'ts', to: 't͡s', enabled: true }),
        expect.objectContaining({ from: 'ng', to: 'ŋ', enabled: true })
      ])
    )
    expect(L.prosody.type).toBe('tone')
    expect(L.prosody.tones).toHaveLength(5)
    expect(L.orthographies).toHaveLength(2)
    // 音节文字：拼合打开，竖排打开
    const syl = L.scripts[0]
    expect(syl.packing?.enabled).toBe(true)
    expect(syl.vertical).toBe(true)
    // 重叠构形推出的复数在词条里
    const lun = p.lexemes.find((l) => l.lemma === 'lun35')!
    expect(lun.forms['复数'].surface).toBe('lun35lun35')
    // 罗马化里 ts、ng 是一个音：强调重叠取头两个音是 tsi，不是 ts
    const tsing = p.lexemes.find((l) => l.lemma === 'tsing55')!
    expect(tsing.forms['强调'].surface).toBe('tsitsing55')
    // 只有分不出来的同形词 hok33 留着没确认
    const open = p.sentences.flatMap((s) =>
      s.tokens.filter((t) => !t.confirmed).map((t) => t.surface)
    )
    expect(open).toEqual(['hok33'])
    // 同形词按这句的译文挑：「我学了」是 学，「房子是红的」是 红
    const pick = (text: string): string => {
      const s = p.sentences.find((x) => x.text === text)!
      const t = s.tokens.find((x) => x.surface === 'hok33')!
      const id = t.analyses[t.chosen].lexemeId
      return p.lexemes.find((l) => l.id === id)!.senses[0].definition.zh
    }
    expect(pick('ngo21 hok33 ta33')).toContain('学')
    expect(pick('wa55 hok33')).toBe('红')
    // 代词复数：@tui55 引用词条，带空格的形式在语料里并成一个词
    const ngo = p.lexemes.find((l) => l.lemma === 'ngo21')!
    expect(ngo.forms['复数'].surface).toBe('ngo21 tui55')
    expect(
      p.sentences.some((s) => s.tokens.some((t) => t.surface === 'ngo21 tui55' && t.confirmed))
    ).toBe(true)
    expect(p.customFields.find((f) => f.name.zh === '异体字')?.scriptId).toBe(syl.id)
    expect(transcribe(L, L.orthographies[0], 'tsa55')).toBe('t͡sa˥')
    expect(transcribe(L, L.orthographies[0], 'ngo21')).toBe('ŋo˨˩')
    // 连读变调：35 后面还有音节读 33（软件里正字法规则带着这门语言的音类 C、V）
    const sandhi = parseRuleText(L.orthographies[0].rulesToIpa, {
      classes: languageParseOptions(L).classes
    })
    expect(runRules(sandhi, 'lun35').output).toBe('lun˧˥')
    expect(runRules(sandhi, 'lun35lun35').output).toBe('lun˧lun˧˥')
    // 按字号写的意音文字：词条的「字号」模块逐词写，没有字号的虚词照原文
    const logo = L.scripts.find((s) => s.name === 'Tsahun 刻符')!
    expect(logo.from).toMatch(/^custom:/)
    const first = p.sentences.find((s) => s.text === 'ngo21 kwe51 ta33 sip51')!
    expect(sentenceScriptText(p, L, logo, first)).toBe('⼰ ⼝ ta33 ⿂')
    expect(
      lexemeScript(
        L,
        logo,
        p.lexemes.find((l) => l.lemma === 'wa55')!
      )
    ).toBe('⼧ ⼈')
  })

  it('Tsahun optional morpheme-slot demo reproduces existing adjacent particles without changing default forms', () => {
    const p = load('Tsahun.laim.json'),
      lang = p.languages[0]
    const slot = p.morphemeSlots!.find((item) => item.name === '语料小品词')!
    const demo = p.paradigms.find((item) => item.name.zh === '语素槽（语料组合示范）')!
    expect(demo.appliesToAll).not.toBe(true)
    expect(
      p.posList.every(
        (pos) => pos.paradigmId !== demo.id && !pos.extraParadigmIds?.includes(demo.id)
      )
    ).toBe(true)
    const cells = paradigmSlots(demo, p.categories, p.settings.glossLanguages)
    expect(cells).toHaveLength(1)
    expect(cells[0].label).toBe('语料组合')
    const generator = demo.generators[cells[0].key]
    expect(generator).toMatchObject({
      kind: 'pipeline',
      stem: 'lemma',
      steps: [{ kind: 'suffix', text: '', morphemeSlot: slot.id, slotBefore: ' ' }]
    })
    const before = JSON.stringify(p.lexemes),
      ctx = makeContext(p, lang)
    for (const [lemma, particle] of [
      ['kwe51', 'ta33'],
      ['lun35', 'lo21']
    ]) {
      const word = p.lexemes.find((item) => item.lemma === lemma)!
      const morpheme = p.morphemes.find((item) => item.id === word.morphemeBindings![slot.id])!
      expect(morpheme).toMatchObject({
        form: particle,
        type: 'particle',
        languageId: word.languageId
      })
      expect(word.paradigmId).not.toBe(demo.id)
      expect(word.extraParadigms?.some((item) => item.paradigmId === demo.id)).not.toBe(true)
      const result = generateFormWithDiagnostics(ctx, word, demo, cells[0])
      expect(result.diagnostics).toEqual([])
      expect(result.generated?.surface).toBe(`${lemma} ${particle}`)
      expect(result.generated?.trace.join('\n')).toContain(
        `语素槽「语料小品词」引用语素「${particle}」`
      )
      expect(
        p.sentences.some((sentence) => sentence.text.includes(result.generated!.surface))
      ).toBe(true)
      expect(word.forms).not.toHaveProperty('语料组合')
    }
    expect(JSON.stringify(p.lexemes)).toBe(before)
    const unbound = p.lexemes.find((word) => word.lemma === 'wa55')!
    expect(generateFormWithDiagnostics(ctx, unbound, demo, cells[0]).generated).toBeNull()
    expect(p.docs.find((d) => d.title === '关于这个示例')!.markdown).toContain(
      '语素槽（语料组合示范）'
    )
    expect(
      load('Aelith.laim.json').docs.find((d) => d.title === '关于这个示例')!.markdown
    ).toContain('附标与 RIME 迁移入门')
  })

  it('both public projects introduce script glyph sources in the bilingual corpus exercise', () => {
    const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
    for (const [id, file] of [
      ['aelith', 'Aelith.laim.json'],
      ['tsahun', 'Tsahun.laim.json']
    ] as const) {
      const p = load(file)
      expect(p.docs.find((doc) => doc.title === '关于这个示例')?.markdown).toContain(
        '每个字形所用的原文'
      )
      localizeExampleDocs(p, id, en, 'en')
      expect(p.docs.some((doc) => doc.markdown.includes('each glyph'))).toBe(true)
      expect(p.docs.some((doc) => doc.markdown.includes('Update corpus entry'))).toBe(true)
    }
  })

  it('示例的每一篇文档都有英文版，英文版里的链接都对得上（界面不是中文时打开示例换成英文那份）', () => {
    const en = JSON.parse(readFileSync(join(dir, 'docs-en.json'), 'utf8')) as ExampleDocsEn
    for (const [id, file] of [
      ['aelith', 'Aelith.laim.json'],
      ['tsahun', 'Tsahun.laim.json']
    ] as const) {
      const p = load(file)
      const titles = p.docs.map((d) => d.title)
      expect(Object.keys(en[id]).sort(), id).toEqual([...titles].sort())
      expect(localizeExampleDocs(p, id, en, 'zh')).toBe(0)
      expect(localizeExampleDocs(p, id, en, 'en')).toBe(titles.length)
      for (const d of p.docs) {
        expect(d.markdown, d.title).not.toMatch(/关于这个示例|语法概要/)
        for (const m of d.markdown.matchAll(/\[\[([^\]]+)\]\]/g)) {
          const embedded = parseDocEmbed(m[1])
          if (embedded) {
            const resolved = createDocEmbedResolver(p, d.languageId)(embedded)
            expect(resolved?.target?.id, m[1]).toBe(embedded.id)
            continue
          }
          const hit = docLink(p, m[1]).hit
          expect(hit, `${d.title}: ${m[1]}`).not.toBeNull()
          expect(hit!.subMissing, m[1]).toBe(false)
        }
      }
    }
  })
})
