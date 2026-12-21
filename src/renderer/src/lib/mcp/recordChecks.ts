import { etymologyPaths } from '$lib/core/etymologyPaths'
import { tokenizeOptionsFor } from '$lib/engine/gloss/assign'
import type { GlyphDrawing, Language, Project, Token } from '$lib/core/model'
import type { ToneCondition, ToneContour, ToneArrow } from '$lib/core/toneModel'
import { validSoundFeatureName } from '$lib/core/soundFeatures'
import { languageLineage } from '$lib/core/factory'
import { paradigmInLanguage } from '$lib/core/paradigmBindings'
import { paradigmFor } from '$lib/engine/morph'
import { validGlyphGap } from '$lib/script/spacing'
import { normalizeEditorSettings } from '$lib/script/glyphEditor'
import { projectFolders } from '$lib/core/projectFolders'
import { isObj, type Obj } from './recordSchema'
import { collections, groups, type Collection } from './collections'
import { tokensMatchText } from '$lib/engine/gloss/tokens'

const inRange = (v: number, min: number, max = Number.MAX_SAFE_INTEGER): boolean =>
  Number.isSafeInteger(v) && v >= min && v <= max

// 在生成槽位之前检查每一个前缀的大小，末尾的空维度不能掩盖前面已经展开的组合。
function checkDimensions(p: Project, report: (message: string) => void): void {
  const sizes = new Map(p.categories.map((c) => [c.id, c.values.length]))
  for (const par of p.paradigms) {
    let count = 1
    if (new Set(par.dimensionIds).size !== par.dimensionIds.length)
      report(par.id + ' 的构形维度重复')
    for (const id of par.dimensionIds) {
      count *= Math.max(1, sizes.get(id) ?? 0)
      if (
        count > 100000 ||
        count * par.dimensionIds.length > 1000000 ||
        par.dimensionIds.length > 128
      ) {
        report(par.id + ' 的维度组合过多，请先缩小范围')
        break
      }
    }
  }
}
export function checkAnalysisBudget(p: Project): void {
  checkDimensions(p, (message) => {
    throw Error(message)
  })
}

function checkDrawing(d: GlyphDrawing, path: string, issues: Set<string>): void {
  const coordinate = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= 65535
  let count = 0
  if (!coordinate(d.advance) || d.advance < 0) issues.add(path + ' 字宽超出字体单位范围')
  for (const stroke of d.strokes) {
    count += stroke.points.length + (stroke.nodes?.length ?? 0)
    if (
      stroke.width <= 0 ||
      !coordinate(stroke.width) ||
      stroke.points.some((pt) => !pt.every(coordinate)) ||
      stroke.nodes?.some((n) => ![n.point, n.in, n.out].every((pt) => pt.every(coordinate)))
    )
      issues.add(path + ' 笔画坐标或宽度无效')
  }
  for (const contour of d.contours ?? []) {
    count += contour.cmds.length
    if (
      contour.cmds.some((cmd) => cmd.some((v) => typeof v === 'number' && !coordinate(v))) ||
      contour.smooth?.some((i) => !inRange(i, 0, contour.cmds.length - 1))
    )
      issues.add(path + ' 轮廓坐标或锚点无效')
  }
  if (count > 65535) issues.add(path + ' 单个字形的节点过多')
}

function checkProsody(lang: Language, issues: Set<string>): void {
  const key = lang.id
  const problem = (name: string): void => {
    issues.add(key + ' ' + name)
  }
  const levels = (row: ToneContour, owner: string): void => {
    if (row.length > 16 || row.some((v) => v !== null && !inRange(v, 1, 5)))
      problem(owner + ' 的声层点须为 1 至 5 的整数或 null，每单位最多 16 点')
  }
  const arrows = (arrow: ToneArrow | undefined, owner: string): void => {
    if (arrow?.positions?.some((n) => !inRange(n, 1))) problem(owner + ' 的箭头位置应为正整数')
  }
  for (const pattern of lang.prosody.pitchPatterns ?? []) {
    if (pattern.fallAt != null && !inRange(pattern.fallAt, 1))
      problem(pattern.id + ' 的下降位置应为正整数')
    for (const contour of pattern.contours ?? []) levels(contour, pattern.id)
    arrows(pattern.arrow, pattern.id)
  }
  const sys = lang.prosody.toneSystem
  if (!sys) return
  const tones = new Set(sys.phonemes.map((t) => t.id)),
    patterns = new Set(sys.patterns.map((t) => t.id))
  const matches = new Set([...tones, '@none', '@toned', '@H', '@L', '@boundary'])
  const tone = (id: string | null | undefined, owner: string): void => {
    if (id != null && !tones.has(id)) problem(owner + ' 引用了不存在的声调音位 ' + id)
  }
  const units = (condition: { minUnits?: number; maxUnits?: number }, owner: string): void => {
    const { minUnits: min, maxUnits: max } = condition
    if (
      (min !== undefined && !inRange(min, 1, 512)) ||
      (max !== undefined && !inRange(max, 1, 512)) ||
      (min !== undefined && max !== undefined && min > max)
    )
      problem(owner + ' 的承调单位范围无效')
  }
  const when = (c: ToneCondition, owner: string): void => {
    units(c, owner)
    if (c.at !== undefined && (!inRange(c.at, -512, 512) || !c.at))
      problem(owner + ' 的声调位置无效')
    for (const m of [c.before, c.after])
      if (m && !matches.has(m)) problem(owner + ' 的声调条件不存在 ' + m)
  }
  if (sys.rules.length > 128 || sys.constraints.length > 128)
    problem('变调规则和表层限制各至多 128 条')
  if (sys.defaultPatternId && !patterns.has(sys.defaultPatternId))
    problem('默认词调不存在 ' + sys.defaultPatternId)
  if (sys.defaultLevel != null) levels([sys.defaultLevel], '默认调值')
  tone(sys.defaultToneId, '默认声调')
  arrows(sys.arrow, '声调系统')
  for (const t of sys.phonemes) {
    levels(t.levels, t.id)
    for (const v of t.variants ?? []) {
      levels(v.levels, v.id)
      when(v.when, v.id)
    }
  }
  for (const pat of sys.patterns) {
    for (const id of pat.tones) tone(id, pat.id)
    if (pat.nucleus != null && !inRange(pat.nucleus, 1, 512)) problem(pat.id + ' 的调核位置无效')
    arrows(pat.arrow, pat.id)
  }
  for (const rule of sys.rules) {
    when(rule.when, rule.id)
    if (rule.target && !matches.has(rule.target))
      problem(rule.id + ' 的变调目标不存在 ' + rule.target)
    tone(rule.outputToneId, rule.id)
    if (rule.levels) levels(rule.levels, rule.id)
  }
  for (const row of sys.constraints) {
    units(row, row.id)
    if (row.count != null && !inRange(row.count, 1, 512)) problem(row.id + ' 的承调单位数量无效')
  }
}

/** 显式栈避免导入的长链占满调用栈。 */
function cycles(edges: Map<string, string[]>, label: string, issues: Set<string>): void {
  const done = new Set<string>(),
    active = new Set<string>()
  for (const first of edges.keys()) {
    if (done.has(first)) continue
    const stack = [{ id: first, i: 0 }]
    while (stack.length) {
      const top = stack[stack.length - 1],
        next = edges.get(top.id) ?? []
      active.add(top.id)
      if (top.i >= next.length) {
        active.delete(top.id)
        done.add(top.id)
        stack.pop()
        continue
      }
      const child = next[top.i++]
      if (active.has(child)) issues.add(label + ' 循环引用 ' + child)
      else if (!done.has(child) && edges.has(child)) stack.push({ id: child, i: 0 })
    }
  }
}

function checkTokens(tokens: Token[]): void {
  let roots = 0,
    hasSyntax = false
  for (const [i, token] of tokens.entries()) {
    if (!inRange(token.chosen, 0, Math.max(0, token.analyses.length - 1)))
      throw Error('分析序号越界')
    if (token.syntax) {
      hasSyntax = true
      if (!inRange(token.syntax.head, 0, tokens.length) || token.syntax.head === i + 1)
        throw Error('句法中心词序号无效')
      if (!token.syntax.head) roots++
    }
    for (const { part } of token.analyses)
      if (part && (!inRange(part.n, 1, tokens.length) || !inRange(part.i, 0, part.n - 1)))
        throw Error('分段词的序号或总数无效')
  }
  if (!hasSyntax) return
  if (tokens.every((t) => t.syntax) && roots !== 1) throw Error('完整的句法分析只能有一个根')
  const done = new Set<number>()
  for (let i = 0; i < tokens.length; i++) {
    const chain = new Set<number>()
    let j = i
    while (j >= 0 && !done.has(j)) {
      if (chain.has(j)) throw Error('句法中心词不能循环引用')
      chain.add(j)
      j = (tokens[j].syntax?.head ?? 0) - 1
    }
    for (const v of chain) done.add(v)
  }
}

// 只拒绝本次新引入的冲突，旧工程里已有的孤立引用不妨碍修订无关记录。
export function projectIssues(p: Project): Set<string> {
  const issues = new Set<string>()
  checkDimensions(p, (message) => issues.add(message))
  const index = new Map<string, Set<string>>()
  for (const c of collections) {
    const ids = new Set<string>()
    for (const group of groups(p, c)) {
      const local = new Set<string>()
      for (const row of group.rows) {
        const id = String(row[c.identity])
        if (
          id.trim() !== id ||
          id.length > 4096 ||
          id.includes('\0') ||
          (c.identity === 'id' && ['constructor', 'prototype', '__proto__'].includes(id))
        )
          issues.add(
            c.name + ' 的标识无效，请去掉首尾空格并限制在 4096 字符以内：' + id.slice(0, 100)
          )
        if (!id.trim() || local.has(id) || (c.identity === 'id' && ids.has(id)))
          issues.add(c.name + ' 中标识为空或重复：' + id)
        local.add(id)
        ids.add(id)
      }
    }
    index.set(c.name, ids)
  }
  const ids = (kind: string): Set<string> => index.get(kind)!
  function ref(path: string, kind: string, id: unknown, allowed?: Set<string>): void {
    if (id != null && id !== '' && (typeof id !== 'string' || !(allowed ?? ids(kind))?.has(id)))
      issues.add(path + ' 引用了不存在或不适用的 ' + kind + ' ' + String(id))
  }
  function tree(
    rows: { id: string }[],
    parent: (r: Obj) => string | null | undefined,
    kind: string
  ): void {
    const parents = new Map(rows.map((r) => [r.id, parent(r as unknown as Obj)])),
      done = new Set<string>()
    for (const row of rows) {
      let id: string | null | undefined = row.id
      const chain = new Set<string>()
      while (id && !done.has(id)) {
        if (chain.has(id)) {
          issues.add(kind + ' 存在循环：' + id)
          break
        }
        chain.add(id)
        id = parents.get(id)
        ref(kind + ' ' + row.id, kind, id)
      }
      for (const x of chain) done.add(x)
    }
  }
  for (const [kind, rows, key] of [
    ['languages', p.languages, 'parentId'],
    ['languageGroups', p.languageGroups ?? [], 'parentId'],
    ['folders', p.folders ?? projectFolders(p), 'parentId'],
    ['paradigms', p.paradigms, 'inheritsFrom']
  ] as const)
    tree(rows, (r) => r[key] as string | undefined, kind)
  if (!p.languages.length) issues.add('项目至少保留一门语言')
  ref('默认语言', 'languages', p.settings.defaultLanguageId)
  ref('默认画板预设', 'glyphPresets', p.glyphEditor?.defaultPresetId)
  for (const preset of p.glyphEditor?.presets ?? []) {
    const s = preset.settings,
      normalized = normalizeEditorSettings(s)
    for (const k of ['width', 'advance', 'step', 'originX', 'originY'] as const)
      if (s[k] !== normalized[k]) issues.add(preset.id + ' 的画板参数越界 ' + k)
    if (s.guides.length > 40 || s.guides.some((g) => Math.abs(g.position) > 5000))
      issues.add(preset.id + ' 辅助线数量或位置超限')
  }
  for (const g of p.languageGroups ?? []) ref(g.id, 'languages', g.protoLanguageId)
  const scope = new Map<string, Map<string, Set<string>>>()
  for (const lang of p.languages) {
    const local = new Map<string, Set<string>>()
    scope.set(lang.id, local)
    checkProsody(lang, issues)
    for (const feature of lang.features ?? [])
      if (!validSoundFeatureName(feature.name))
        issues.add(feature.id + ' 的语音特征名称无效，请使用字母开头并去掉空格和规则符号')
    for (const table of [lang.phonotactics, lang.phonotactics.spelling]) {
      if (!table) continue
      if (
        !inRange(table.minSyllables, 1, 512) ||
        !inRange(table.maxSyllables, table.minSyllables, 512)
      )
        issues.add(lang.id + ' 的最小、最大音节数需要是 1 至 512 之间的递增或相等整数')
      for (const [key, weight] of Object.entries(table.weights))
        if (weight < 0 || weight > Number.MAX_SAFE_INTEGER)
          issues.add(lang.id + ' 的配列权重无效 ' + key)
    }
    for (const split of lang.syllable.clusterSplits ?? [])
      if (!inRange(split.after, 0, Array.from(split.cluster).length))
        issues.add(split.id + ' 的辅音串分界位置无效')
    local.set('pitchPatterns', new Set(lang.prosody.pitchPatterns?.map((t) => t.id)))
    local.set('声调音位', new Set(lang.prosody.toneSystem?.phonemes.map((t) => t.id)))
    local.set('词调', new Set(lang.prosody.toneSystem?.patterns.map((t) => t.id)))
    for (const k of ['orthographies', 'dialects', 'scripts', 'stages', 'phonemes'] as const)
      local.set(k, new Set(lang[k]?.map((x) => x.id)))
    ref(lang.id, 'languageGroups', lang.groupId)
    if (lang.orthographies.filter((o) => o.isPrimary).length !== 1)
      issues.add(lang.id + ' 必须有且仅有一个主要正字法')
    for (const ph of lang.phonemes)
      for (const id of Object.keys(ph.graphemes))
        ref(ph.id, 'orthographies', id, local.get('orthographies'))
    for (const o of lang.orthographies)
      for (const list of Object.values(o.phonemeRules ?? {}))
        for (const r of list) ref(o.id, 'phonemes', r.phonemeId, local.get('phonemes'))
    ref(
      lang.id,
      'pitchPatterns',
      lang.prosody.defaultPitchPatternId,
      new Set(lang.prosody.pitchPatterns?.map((x) => x.id))
    )
    for (const sc of lang.scripts) {
      const groupIds = new Set(sc.kerningGroups?.map((x) => x.id))
      if (groupIds.size !== (sc.kerningGroups?.length ?? 0) || groupIds.has(''))
        issues.add(sc.id + ' 字偶群组 id 重复或为空')
      if (sc.from?.startsWith('pron:'))
        ref(sc.id, 'orthographies', sc.from.slice(5), local.get('orthographies'))
      if (sc.from?.startsWith('custom:')) ref(sc.id, 'customFields', sc.from.slice(7))
      if (sc.letterSpacing !== undefined && !validGlyphGap(sc.letterSpacing))
        issues.add(sc.id + ' 字距应在 -1 到 3 em 之间')
      for (const pair of sc.kerningPairs ?? []) {
        if (pair.leftGroup) ref(sc.id, '字偶群组', pair.left, groupIds)
        if (pair.rightGroup) ref(sc.id, '字偶群组', pair.right, groupIds)
        if (!pair.left || !pair.right || !validGlyphGap(pair.adjustment))
          issues.add(sc.id + ' 的字偶端点或字距无效')
      }
      for (const g of [...sc.glyphs, ...(sc.components ?? [])])
        if (g.drawing) checkDrawing(g.drawing, g.id, issues)
      for (const g of sc.glyphs)
        for (const id of Object.values(g.kerningGroups ?? {})) ref(g.id, '字偶群组', id, groupIds)
      for (const id of [
        ...(sc.folderScope?.folderIds ?? []),
        ...(sc.folderScope?.excludedFolderIds ?? [])
      ])
        ref(sc.id, 'folders', id)
    }
  }
  for (const rs of p.ruleSets) {
    for (const id of Object.values(rs.stageLanguages)) ref(rs.id, 'languages', id)
    for (const [marker, id] of Object.entries(rs.stageLanguageStages ?? {})) {
      const lang = rs.stageLanguages[marker]
      ref(
        rs.id + ' 阶段 ' + marker,
        'stages',
        id,
        (lang && scope.get(lang)?.get('stages')) || new Set()
      )
    }
  }
  for (const c of p.categories) for (const id of c.posIds ?? []) ref(c.id, 'posList', id)
  for (const field of p.customFields) {
    for (const id of field.languageIds) ref(field.id, 'languages', id)
    ref(field.id, 'scripts', field.scriptId)
  }
  for (const pos of p.posList) {
    for (const id of [
      pos.paradigmId,
      ...(pos.extraParadigmIds ?? []),
      ...(pos.defaultParadigmIds ?? [])
    ])
      ref(pos.id, 'paradigms', id)
    for (const id of pos.components ?? []) ref(pos.id, 'posList', id)
    const assigned = new Set([pos.paradigmId, ...(pos.extraParadigmIds ?? [])])
    for (const id of pos.defaultParadigmIds ?? [])
      if (!assigned.has(id)) issues.add(pos.id + ' 默认构形尚未绑定 ' + id)
  }
  cycles(new Map(p.posList.map((pos) => [pos.id, pos.components ?? []])), '复合词类', issues)
  const catValues = new Map(p.categories.map((c) => [c.id, new Set(c.values.map((v) => v.id))]))
  const paradigms = new Map(p.paradigms.map((x) => [x.id, x]))
  const variants = new Map(
    p.paradigms.map((par) => [par.id, new Set(par.variants.map((v) => v.id))])
  )
  const validVariant = (
    path: string,
    id: string | null | undefined,
    v: string | null | undefined
  ): void => {
    if (v) ref(path, 'variants', v, variants.get(id ?? '') ?? new Set())
  }
  const slot = (path: string, paradigm: string | null | undefined, key: string): void => {
    if (!key) return
    const [base, variant, ...rest] = key.split('#')
    if (rest.length || !base) issues.add(path + ' 槽位键错误 ' + key)
    for (const id of base.split('|')) {
      if (!id) issues.add(path + ' 槽位键错误 ' + key)
      else ref(path, 'categoryValues', id)
    }
    validVariant(path, paradigm, variant)
  }
  const bindings = (
    path: string,
    lang: string,
    id?: string | null,
    variant?: string | null
  ): void => {
    ref(path, 'paradigms', id)
    const par = id ? paradigms.get(id) : undefined
    if (par && (par.appliesToAll || !paradigmInLanguage(par, lang)))
      issues.add(path + ' 构形不适用于该词条 ' + id)
    validVariant(path, id, variant)
  }
  for (const par of p.paradigms) {
    ref(par.id, 'languages', par.languageId)
    ref(par.id, 'languages', par.appliesToLanguageId)
    for (const id of par.boundPosOrder ?? []) ref(par.id, 'posList', id)
    for (const id of par.dimensionIds) ref(par.id, 'categories', id)
    for (const key of [...par.disabledSlots, ...(par.lockedSlots ?? [])]) slot(par.id, par.id, key)
    for (const [key, gen] of Object.entries(par.generators)) {
      slot(par.id, par.id, key)
      if (gen.kind === 'reduplication' && gen.scope !== 'full' && !inRange(gen.length, 1, 4096))
        issues.add(par.id + ' 重叠长度无效')
      if (gen.kind === 'affix-sca') ref(par.id, 'ruleSets', gen.ruleSetId)
      if (gen.kind !== 'pipeline') continue
      ref(par.id, 'paradigms', gen.base?.paradigmId)
      validVariant(par.id, gen.base?.paradigmId ?? par.id, gen.base?.variantId)
      if (gen.base) slot(par.id, gen.base.paradigmId ?? par.id, gen.base.slotKey)
      for (const step of [...gen.steps, ...(gen.pron?.steps ?? [])]) {
        if (step.kind === 'sca') ref(par.id, 'ruleSets', step.ruleSetId)
        if (
          step.kind === 'reduplication' &&
          step.scope !== 'full' &&
          !inRange(step.length, 1, 4096)
        )
          issues.add(step.id + ' 重叠长度无效')
        if (step.kind === 'paradigm') {
          ref(par.id, 'paradigms', step.paradigmId)
          validVariant(par.id, step.paradigmId, step.variantId)
          slot(par.id, step.paradigmId, step.slotKey)
        }
        if ('morphemeSlot' in step) ref(par.id, 'morphemeSlots', step.morphemeSlot)
      }
    }
  }
  const sourceEdges = new Map<string, string[]>()
  const wordRows = new Map(p.lexemes.map((l) => [l.id, l]))
  const morphs = new Map(p.morphemes.map((m) => [m.id, m.languageId]))
  // 分词索引允许逐级沿用祖语语素，逐词的构形槽和声调绑定则只认本语言。
  const lineages = new Map<string, Set<string>>()
  function analysisMorpheme(lang: string, id: string): boolean {
    const from = morphs.get(id)
    if (!from) return false
    if (from === lang) return true
    let chain = lineages.get(lang)
    if (!chain) {
      chain = new Set(languageLineage(p.languages, lang).map((l) => l.id))
      lineages.set(lang, chain)
    }
    return chain.has(from)
  }
  for (const row of [...p.lexemes, ...p.morphemes, ...p.sentences, ...p.phrasebook, ...p.docs]) {
    const key = row.id,
      lang = row.languageId
    ref(key, 'languages', lang)
    if (!lang && !('markdown' in row)) issues.add(key + ' 缺少所属语言')
    const local = scope.get(lang ?? '')
    if ('folderId' in row) ref(key, 'folders', row.folderId)
    if ('stageId' in row) ref(key, 'stages', row.stageId, local?.get('stages'))
    if ('etymology' in row) {
      const from = ('lemma' in row ? 'lexeme:' : 'morpheme:') + key
      const refs: string[] = []
      sourceEdges.set(from, refs)
      const senses = new Set('senses' in row ? row.senses.map((s) => s.id) : [])
      for (const path of etymologyPaths(row)) {
        if (
          path.senseIds &&
          (new Set(path.senseIds).size !== path.senseIds.length ||
            path.senseIds.some((id) => !senses.has(id)))
        )
          issues.add(key + ' 演化路径的关联义项不存在或重复')
        for (const src of path.sources) {
          if (src.kind === 'external') continue
          refs.push(src.kind + ':' + src.id)
          ref(key, src.kind === 'lexeme' ? 'lexemes' : 'morphemes', src.id)
          if (!src.id || src.id === key) issues.add(key + ' 词源不能指向空记录或自身')
          if (
            src.kind === 'lexeme' &&
            src.formKey &&
            !Object.hasOwn(wordRows.get(src.id)?.forms ?? {}, src.formKey)
          )
            issues.add(key + ' 词源的屈折形不存在 ' + src.id + ' ' + src.formKey)
        }
      }
      for (const [k, v] of Object.entries(row.features)) {
        ref(key, 'categories', k)
        ref(key, 'categoryValues', v, catValues.get(k))
      }
      if (row.stress) {
        ref(key, 'posList', row.stress.posId)
        if (!Number.isSafeInteger(row.stress.special)) issues.add(key + ' 的特殊重音位置应为整数')
      }
    }
    if ('scriptForms' in row)
      for (const id of Object.keys(row.scriptForms)) ref(key, 'scripts', id, local?.get('scripts'))
    if ('pronunciations' in row)
      for (const id of Object.keys(row.pronunciations))
        ref(key, 'orthographies', id, local?.get('orthographies'))
    if ('allomorphs' in row) {
      for (const a of row.allomorphs)
        for (const id of a.values ?? []) ref(key, 'categoryValues', id)
      for (const id of row.tone?.tones ?? []) ref(key, '声调音位', id, local?.get('声调音位'))
    }
    if ('senses' in row) {
      for (const id of [row.posId, ...(row.extraPosIds ?? [])]) ref(key, 'posList', id)
      for (const id of row.dialectIds) ref(key, 'dialects', id, local?.get('dialects'))
      for (const entry of row.relations) {
        ref(key, 'lexemes', entry.lexemeId)
        if (entry.lexemeId === key) issues.add(key + ' 不能关联到自身')
      }
      for (const sense of row.senses) {
        ref(key, 'posList', sense.posId)
        for (const id of sense.dialectIds) ref(key, 'dialects', id, local?.get('dialects'))
        for (const id of sense.examples) ref(key, 'sentences', id)
      }
      for (const id of Object.keys(row.custom ?? {})) ref(key, 'customFields', id)
      const primary = row.paradigmId || (row.paradigmVariantId ? paradigmFor(p, row)?.id : null)
      bindings(key, row.languageId, primary, row.paradigmVariantId)
      for (const v of row.extraParadigms ?? [])
        bindings(key, row.languageId, v.paradigmId, v.variantId)
      for (const id of row.hiddenPronunciationIds ?? [])
        ref(key, 'orthographies', id, local?.get('orthographies'))
      for (const id of row.scriptFormInflections ?? [])
        ref(key, 'scripts', id, local?.get('scripts'))
      for (const f of Object.values(row.forms)) {
        for (const id of [
          ...Object.keys(f.scriptForms ?? {}),
          ...Object.keys(f.scriptPrefixes ?? {})
        ])
          ref(key, 'scripts', id, local?.get('scripts'))
        if (f.generatedBy) {
          bindings(key, row.languageId, f.generatedBy.paradigmId, f.generatedBy.variantId)
          slot(key, f.generatedBy.paradigmId, f.generatedBy.slotKey)
        }
      }
      for (const origin of row.hiddenFormSlots ?? []) {
        bindings(key, row.languageId, origin.paradigmId, origin.variantId)
        slot(key, origin.paradigmId, origin.slotKey)
      }
      ref(key, 'pitchPatterns', row.pitchAccent?.patternId, local?.get('pitchPatterns'))
      if (row.pitchAccent?.fallAt != null && !inRange(row.pitchAccent.fallAt, 1))
        issues.add(key + ' 的下降位置无效')
      if (row.wordTone) {
        const t = row.wordTone
        ref(key, '词调', t.patternId, local?.get('词调'))
        if (t.nucleus != null && !inRange(t.nucleus, 1, 512)) issues.add(key + ' 的调核位置无效')
        for (const [unit, id] of Object.entries(t.units ?? {})) {
          if (!/^[1-9]\d*$/.test(unit) || !inRange(Number(unit), 1, 512))
            issues.add(key + ' 的承调单位序号无效 ' + unit)
          ref(key, '声调音位', id, local?.get('声调音位'))
        }
        for (const b of t.morphemes ?? []) {
          if (morphs.get(b.morphemeId) !== lang)
            issues.add(key + ' 的声调引用了无效语素 ' + b.morphemeId)
          if (!inRange(b.start, 1, 512) || !inRange(b.count, 1, 513 - b.start))
            issues.add(key + ' 的语素声调位置无效 ' + b.id)
        }
      }
      for (const [slot, id] of Object.entries(row.morphemeBindings ?? {})) {
        ref(key, 'morphemeSlots', slot)
        ref(key, 'morphemes', id)
        if (id && morphs.get(id) !== lang) issues.add(key + ' 语素槽与语素的语言不一致')
      }
    }
    if ('orthoTexts' in row) {
      for (const id of row.hiddenScriptIds ?? []) ref(key, 'scripts', id, local?.get('scripts'))
      ref(key, 'orthographies', row.sourceOrthographyId, local?.get('orthographies'))
      for (const id of Object.keys(row.orthoTexts))
        ref(key, 'orthographies', id, local?.get('orthographies'))
    }
    if ('tokens' in row && row.tokens)
      for (const token of row.tokens)
        for (const analysis of token.analyses) {
          const checkWord = (id: unknown): void => {
            if (typeof id === 'string' && id && wordRows.get(id)?.languageId !== lang)
              issues.add(key + ' 的分析引用了无效词条 ' + id)
          }
          checkWord(analysis.lexemeId)
          for (const morph of analysis.morphs) {
            checkWord(morph.lexemeId)
            if (morph.morphemeId && !analysisMorpheme(row.languageId, morph.morphemeId))
              issues.add(key + ' 的分析引用了无效语素 ' + morph.morphemeId)
          }
        }
  }
  cycles(sourceEdges, '词源', issues)
  return issues
}

export function validateRecord(p: Project, c: Collection, row: Obj): void {
  for (const k of c.required) {
    const v = row[k]
    if (
      typeof v === 'string'
        ? !v.trim()
        : isObj(v)
          ? !Object.values(v).some((x) => typeof x === 'string' && x.trim())
          : v == null
    )
      throw Error(c.label + ' 缺少 ' + k)
  }
  if (c.name === 'folders') {
    const peers = projectFolders(p)
    if (
      (!row.parentId && String(row.name).trim().toLowerCase() === 'default') ||
      peers.some(
        (x) =>
          x.id !== row.id &&
          x.name === String(row.name).trim() &&
          (x.parentId ?? '') === (row.parentId ?? '')
      )
    )
      throw Error('同一目录下不能重名或使用保留名称 Default')
  }
  if (c.name === 'sentences' || c.name === 'phrasebook') {
    const tokens = row.tokens as Project['sentences'][number]['tokens'] | undefined
    if (tokens?.length) {
      if (
        !tokensMatchText(
          row.text as string,
          tokens.map((t) => t.surface),
          tokenizeOptionsFor(p, String(row.languageId))
        )
      )
        throw Error('分词与原文不符')
      checkTokens(tokens)
    }
  }
}
