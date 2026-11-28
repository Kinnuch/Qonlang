<script lang="ts">
  /**
   * 表格导入（语料、短语共用），放在页面主区里：选文件或直接粘贴 → 挑分隔符、勾表头 → 每列挑字段 → 导入；
   * 也能选千语集导出的 JSON，整条连分析一起导入。检视器里实时显示导入样例。
   * 分隔符默认自动：不是每行都有同一个分隔符时，当成一行一条、不分列（句子里的逗号不会把句子切开）。
   * 记录怎么变成条目由调用方的 onimport（JSON 是 json.run）决定。
   */
  import { onDestroy, onMount, untrack } from 'svelte'
  import { platform } from '$lib/platform'
  import { t } from '$lib/i18n/index.svelte'
  import {
    parseTableText,
    splitForTableFile,
    looksLikeJson,
    type TableTextSplit,
    type TableTextChoice
  } from '$lib/importers/tableText'
  import { guessColumns, rowsToRecords, type ImportField } from '$lib/importers/corpusIO'
  import { pairSentenceLines, replacePositionalLine } from '$lib/importers/pairedSentenceLines'
  import { lazy, lazyMore } from './lazy.svelte'
  import { normalizeSentence } from '$lib/core/sentenceDedup'
  import { PREVIEW_LIMIT, type PreviewData } from '$lib/importers/preview'
  import { ioFieldLabel } from '$lib/ui/ioLabels'
  import Portal from './Portal.svelte'
  import ImportPreview from './ImportPreview.svelte'
  import HelpDot from './HelpDot.svelte'
  import { FileDown, X, BookOpenText } from '@lucide/svelte'

  let {
    title,
    fields,
    guide = '',
    exists = () => false,
    json = undefined,
    startWithJson = false,
    initialText = '',
    initialSplit = 'auto',
    sentenceLines = false,
    onimport,
    onclose
  }: {
    title: string
    fields: ImportField[]
    /** 格式说明的网址（使用指南里讲表格列名的那一节） */
    guide?: string
    /** 这门语言里是不是已经有这句原文了（样例里标「会跳过」） */
    exists?: (text: string) => boolean
    /** 能导入千语集导出的 JSON 时给：preview 只读成记录，run 真正导入 */
    json?: {
      preview: (content: string) => Record<string, string>[] | null
      run: (content: string) => void
    }
    /** 一打开就去选 JSON 文件（菜单里点的是「从 JSON 导入」） */
    startWithJson?: boolean
    initialText?: string
    initialSplit?: TableTextChoice
    sentenceLines?: boolean
    onimport: (records: Record<string, string>[]) => void
    onclose: () => void
  } = $props()

  type Split = TableTextSplit
  const SPLITS: { value: Split | 'auto'; key: string }[] = [
    { value: 'auto', key: 'auto' },
    { value: 'line', key: 'line' },
    { value: ',', key: 'comma' },
    { value: '\t', key: 'tab' },
    { value: ';', key: 'semicolon' },
    { value: '|', key: 'pipe' }
  ]

  let raw = $state(untrack(() => initialText))
  let fileName = $state('')
  let split = $state<Split | 'auto'>(untrack(() => initialSplit))
  let pairTranslations = $state(false)
  let translationRaw = $state('')
  let translationFileName = $state('')
  let translationLanguage = $state(
    untrack(() => fields.find((f) => f.key.startsWith('tr:'))?.key.slice(3) ?? 'en')
  )
  const translationLanguages = $derived(fields.filter((f) => f.key.startsWith('tr:')))
  const languageListId = $props.id()
  const pairLazy = lazy(40)
  let live = true,
    fileRequest = 0
  onDestroy(() => {
    live = false
    fileRequest++
  })
  /** 选的是 JSON 文件时它的内容（这时不分列、不挑字段） */
  let jsonText = $state('')
  // 粘贴JSON也走结构化通路；明确选「按行」时才把JSON外形的文字当普通文本。
  const activeJson = $derived(
    jsonText || (json && split === 'auto' && looksLikeJson(raw) ? raw : '')
  )
  const jsonRecords = $derived(activeJson && json ? json.preview(activeJson) : null)

  const parsed = $derived(parseTableText(raw, split))
  const resolved = $derived(parsed.split)
  const table = $derived(parsed.rows)
  const colCount = $derived(table.reduce((n, r) => Math.max(n, r.length), 0))
  // 分了列才默认有表头；手动勾过的在换分隔符之前一直算数
  let hasHeader = $derived(resolved !== 'line')
  const header = $derived(hasHeader ? (table[0] ?? null) : null)
  const body = $derived(hasHeader ? table.slice(1) : table)
  const linePairing = $derived(
    sentenceLines && resolved === 'line' && !activeJson && pairTranslations
  )
  const paired = $derived(
    pairSentenceLines(
      raw,
      translationRaw,
      translationLanguage,
      translationLanguages.map((field) => field.key.slice(3))
    )
  )
  // 换了表格或表头设置就重新猜一遍列；手动挑过的列在那之前一直算数
  let columns = $derived(guessColumns(header, fields, colCount))
  const records = $derived(linePairing ? paired.records : rowsToRecords(body, columns, header))
  const canImport = $derived(
    activeJson
      ? !!jsonRecords?.length
      : records.some((r) => r.text) &&
          (!linePairing || (paired.validLanguage && !paired.orphanTranslations))
  )
  /** 字段的显示名：正字法、文字带上它们的名字，自由行用列名 */
  function labelOf(key: string): string {
    if (key.startsWith('extra:')) return key.slice(6).replace(/^#\d+$/, t('io.fields.extra'))
    const f = fields.find((x) => x.key === key)
    return f?.label ? `${ioFieldLabel(key)} · ${f.label}` : ioFieldLabel(key)
  }
  function setColumn(i: number, key: string): void {
    columns = columns.map((c, j) => (j === i ? key : c))
  }
  function pastedSource(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (json && looksLikeJson(text) && json.preview(text) !== null) split = 'auto'
  }

  const total = $derived(activeJson ? (jsonRecords?.length ?? 0) : records.length)
  /** 标出会跳过的：原文为空、已经有了、跟前面重复 */
  function withSkips(
    recs: Record<string, string>[]
  ): { rec: Record<string, string>; skip?: string }[] {
    const seen = new Set<string>()
    return recs.slice(0, PREVIEW_LIMIT).map((rec) => {
      const text = rec.text ?? ''
      const k = normalizeSentence(text)
      const skip = !k
        ? t('importPreview.skipEmpty')
        : exists(text)
          ? t('importPreview.skipExisting')
          : seen.has(k)
            ? t('importPreview.skipRepeat')
            : undefined
      seen.add(k)
      return { rec, skip }
    })
  }
  /** 样例：前几条 */
  const sample = $derived(withSkips(activeJson ? (jsonRecords ?? []) : records))
  /** 测试台：敲的几行按现在的分隔符切开、按选好的那套列映射认（表头不用再敲一遍） */
  function testRows(text: string): PreviewData | null {
    // 选的是 JSON 时就按 JSON 读，跟真导入同一条路
    if (activeJson && json) {
      const recs = json.preview(text)
      return recs?.length ? { records: withSkips(recs) } : null
    }
    // 还没选文件时，分隔符与每列的字段就按这段输入自己猜一遍（跟选了文件时同一套猜法）
    const { rows } = parseTableText(text, split === 'auto' && colCount ? resolved : split)
    if (!rows.length) return null
    const guessed = !columns.length
    const cols = guessed ? guessColumns(null, fields, rows[0].length) : columns
    const recs = withSkips(rowsToRecords(rows, cols, guessed ? null : header))
    return recs.length ? { records: recs } : null
  }

  async function pickFile(onlyJson = false, translation = false): Promise<void> {
    const request = ++fileRequest
    const [f] = await platform.readTextFiles({
      multiple: false,
      extensions: translation
        ? ['txt']
        : onlyJson
          ? ['json']
          : json
            ? ['csv', 'tsv', 'txt', 'json']
            : ['csv', 'tsv', 'txt']
    })
    if (!f || !live || request !== fileRequest) return
    pairLazy.reset()
    if (translation) {
      translationRaw = f.content
      translationFileName = f.name
      return
    }
    fileName = f.name
    const isJson = !!json && /\.json$/i.test(f.name)
    jsonText = isJson ? f.content : ''
    raw = isJson ? '' : f.content
    if (!isJson) split = splitForTableFile(f.name, f.content)
  }
  onMount(() => {
    if (startWithJson) void pickFile(true)
  })
  function run(): void {
    if (!canImport) return
    if (activeJson) {
      if (json && jsonRecords?.length) json.run(activeJson)
      return
    }
    if (!records.some((r) => r.text)) return
    onimport($state.snapshot(records) as Record<string, string>[])
  }
</script>

<div class="panel card" data-table-import>
  <div class="row">
    <strong class="grow">{title}</strong>
    {#if guide}
      <button
        class="btn ghost sm"
        title={t('csv.formatGuideHint')}
        onclick={() => platform.openExternal(guide)}
        ><BookOpenText size={14} />{t('csv.formatGuide')}</button
      >
    {/if}
    <button class="btn ghost icon sm" title={t('common.close')} onclick={onclose}
      ><X size={16} /></button
    >
  </div>
  <div class="row opts">
    <button class="btn sm" data-import-pick onclick={() => pickFile()}
      ><FileDown size={14} />{t('io.pickFile')}</button
    >
    <span class="small muted grow">{fileName || t('io.orPaste')}</span>
    {#if !jsonText}
      {#if sentenceLines}<button
          type="button"
          class="btn sm"
          class:active={split === 'line'}
          data-corpus-text-lines
          onclick={() => (split = 'line')}>{t('corpusTextImport.lines')}</button
        ><HelpDot tip={t('corpusTextImport.linesHint')} />{/if}
      <label class="row small"
        >{t('io.split')}
        <select class="select" data-import-split bind:value={split}>
          {#each SPLITS as s (s.key)}<option value={s.value}>{t(`io.splits.${s.key}`)}</option
            >{/each}
        </select></label
      >
      {#if !activeJson && !linePairing}<label class="row check small"
          ><input
            type="checkbox"
            data-import-header
            checked={hasHeader}
            onchange={(e) => (hasHeader = (e.currentTarget as HTMLInputElement).checked)}
          />{t('io.hasHeader')}</label
        >{/if}
    {/if}
  </div>
  {#if jsonText}
    <p class="small" class:warn={!jsonRecords}>
      {jsonRecords ? t('io.jsonFile') : t('io.badJson')}
    </p>
  {:else}
    {#if sentenceLines && resolved === 'line' && !activeJson}<label class="row check small">
        <input
          type="checkbox"
          data-import-pair-translations
          bind:checked={pairTranslations}
          onchange={() => pairLazy.reset()}
        />
        {t('sentenceLinePairs.enable')}
      </label>{/if}
    <div class="line-sources" class:paired={linePairing}>
      <div class="line-source">
        {#if linePairing}<label for={languageListId + '-original'}
            >{t('sentenceLinePairs.original')}</label
          >{/if}
        <textarea
          id={languageListId + '-original'}
          class="textarea data"
          data-import-raw
          rows="4"
          placeholder={t('io.pastePlaceholder')}
          bind:value={raw}
          onpaste={pastedSource}
          oninput={() => pairLazy.reset()}
        ></textarea>
      </div>
      {#if linePairing}<div class="line-source">
          <div class="row pair-options">
            <label class="grow" for={languageListId + '-translation'}
              >{t('sentenceLinePairs.translation')}</label
            >
            <button
              type="button"
              class="btn sm"
              data-import-pick-translation
              onclick={() => pickFile(false, true)}><FileDown size={14} />{t('io.pickFile')}</button
            >
          </div>
          <input
            class="input"
            data-import-translation-language
            aria-label={t('sentenceLinePairs.language')}
            list={languageListId}
            bind:value={translationLanguage}
            placeholder={t('sentenceLinePairs.language')}
          />
          <datalist id={languageListId}
            >{#each translationLanguages as field (field.key)}<option value={field.key.slice(3)}
                >{field.label ?? field.key.slice(3)}</option
              >{/each}</datalist
          >
          <textarea
            class="textarea"
            id={languageListId + '-translation'}
            data-import-translation-raw
            rows="4"
            placeholder={t('sentenceLinePairs.placeholder')}
            bind:value={translationRaw}
            oninput={() => pairLazy.reset()}
          ></textarea>
          {#if translationFileName}<span class="small muted">{translationFileName}</span>{/if}
        </div>{/if}
    </div>
    {#if linePairing}
      <p class="small muted" data-import-pair-counts>
        {t('sentenceLinePairs.counts', {
          originals: paired.sourceLines,
          translations: paired.translationLines,
          empty: paired.emptyTranslations
        })}
      </p>
      {#if !paired.validLanguage}<p class="small warn">{t('sentenceLinePairs.badLanguage')}</p>{/if}
      {#if paired.orphanTranslations}<p class="small warn" data-import-pair-orphans>
          {t('sentenceLinePairs.orphans', { n: paired.orphanTranslations })}
        </p>{/if}
      {#if paired.rows.length}<div class="map paired-preview" data-import-pair-preview>
          <table class="table">
            <thead
              ><tr
                ><th>#</th><th>{t('sentenceLinePairs.original')}</th><th
                  >{t('sentenceLinePairs.translation')}</th
                ></tr
              ></thead
            ><tbody>
              {#each paired.rows.slice(0, pairLazy.shown) as row, index (row.line)}<tr
                  data-import-pair-row={row.line}
                >
                  <td>{row.line}</td><td class="data pair-original">{row.text || '—'}</td><td
                    ><input
                      class="input"
                      value={row.translation}
                      aria-label={t('sentenceLinePairs.rowTranslation', { n: row.line })}
                      oninput={(e) =>
                        (translationRaw = replacePositionalLine(
                          translationRaw,
                          index,
                          e.currentTarget.value
                        ))}
                    /></td
                  >
                </tr>{/each}
              {#if paired.rows.length > pairLazy.shown}<tr
                  ><td colspan="3"><div use:lazyMore={pairLazy}></div></td></tr
                >{/if}
            </tbody>
          </table>
        </div>{/if}
    {/if}
    {#if activeJson}<p class="small" class:warn={!jsonRecords}>
        {jsonRecords ? t('io.jsonFile') : t('io.badJson')}
      </p>{/if}
    {#if !activeJson && !linePairing && colCount}
      <div class="map">
        <table class="table">
          <thead>
            <tr>
              {#each columns as col, i (i)}
                <th class:off={!col}>
                  <select
                    class="select"
                    value={col}
                    onchange={(e) => setColumn(i, (e.currentTarget as HTMLSelectElement).value)}
                  >
                    <option value="">{t('io.ignore')}</option>
                    {#each fields as f (f.key)}<option value={f.key}>{labelOf(f.key)}</option
                      >{/each}
                  </select>
                  {#if header}<div class="small muted">{header[i] ?? ''}</div>{/if}
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each body.slice(0, 5) as row, r (r)}
              <tr>
                {#each columns as col, i (i)}<td class="data" class:off={!col}>{row[i] ?? ''}</td
                  >{/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
  <div class="row">
    <span class="small muted grow">{t('io.rowsReady', { n: total })}</span>
    <button class="btn" onclick={onclose}>{t('common.cancel')}</button>
    <button class="btn primary" data-import-confirm disabled={!canImport} onclick={run}
      >{t('io.import')}</button
    >
  </div>
</div>

<Portal>
  <ImportPreview
    kind={total ? 'records' : 'empty'}
    {total}
    records={sample}
    fieldLabel={labelOf}
    source={fileName}
    testParse={linePairing ? undefined : testRows}
    testPlaceholder={t('importPreview.phTable')}
  />
</Portal>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    max-width: 980px;
  }
  .map {
    overflow: auto;
    max-height: 40vh;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .map th {
    vertical-align: top;
    min-width: 130px;
  }
  /* 主区窄的时候这一排折行，提示文字不被挤成竖排 */
  .opts {
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .opts .grow {
    flex: 1 1 140px;
    min-width: 0;
  }
  .opts label {
    white-space: nowrap;
  }
  .off {
    opacity: 0.45;
  }
  .line-sources {
    min-width: 0;
  }
  .line-sources.paired {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .line-source {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .pair-options {
    flex-wrap: wrap;
    gap: 6px;
  }
  .pair-original {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .paired-preview td {
    vertical-align: top;
  }
  .paired-preview td:first-child,
  .paired-preview th:first-child {
    min-width: 2.5em;
    width: 2.5em;
  }
  .paired-preview td:last-child {
    min-width: 180px;
  }
  @media (max-width: 1000px) {
    .line-sources.paired {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .warn {
    color: var(--warn);
  }
</style>
