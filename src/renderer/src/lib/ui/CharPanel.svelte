<script lang="ts">
  /**
   * 全局字符面板：浮在所有页面之上，点符号插到最后聚焦的输入框光标处。
   */
  import { featureLabel } from '$lib/ipa/featureLabels'
  import { chars, CHARACTER_TABS } from '$lib/state/chars.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import {
    PLACES,
    MANNERS,
    PULMONIC,
    OTHER_PULMONIC,
    NON_PULMONIC,
    HEIGHTS,
    BACKNESS,
    VOWELS,
    OTHER_VOWELS,
    DIACRITICS,
    SUPRASEGMENTALS,
    TONES,
    SYMBOLS,
    LATIN_EXTRA,
    allSymbols,
    searchSymbols,
    symbolInfo,
    codepoints,
    consonantName,
    vowelName,
    type Sym
  } from '$lib/ipa/data'
  import { X, Search, GripHorizontal, Star, Copy, CornerDownLeft } from '@lucide/svelte'
  import type { Script } from '$lib/core/model'
  import { fontFamilyCss } from '$lib/script/fonts'
  import { BUILTIN_GLYPH_CATEGORIES } from '$lib/script/categorize'
  import { projectCharacterIndex, searchProjectCharacters } from '$lib/script/characterSearch'

  const favorites = $derived(new Set(ui.prefs.savedSymbols))
  function toggleFavorite(text: string): void {
    if (favorites.has(text)) chars.unsave(text)
    else chars.save(text)
  }

  let normalize = $state(true)

  const all = allSymbols()
  const matches = $derived(searchSymbols(all, chars.query))
  const categoryLabel = (category: string): string =>
    BUILTIN_GLYPH_CATEGORIES.includes(category) ? t(`script.categories.${category}`) : category
  // 仅在输入检索词时遍历工程字形表，换工程、编辑字形、切换当前语言都会更新。
  const projectIndex = $derived(
    projectCharacterIndex(
      projectState.project?.languages ?? [],
      projectState.currentLanguageId,
      categoryLabel
    )
  )
  const projectHits = $derived(searchProjectCharacters(projectIndex, chars.query))
  // 字体导入后可能有上万条；分批显示，内置符号也能直接看到。
  let visibleHits = $derived(Math.min(projectHits.length, matches.length ? 5 : 60))

  function label(s: Sym | undefined): string {
    if (!s) return ''
    return i18n.locale.startsWith('zh') ? `${s.zh} · ${s.en}` : `${s.en} · ${s.zh}`
  }
  function title(sym: string, info?: Sym): string {
    const i = info ?? symbolInfo(sym)
    return (i ? label(i) + '\n' : '') + codepoints(sym).join(' ')
  }
  function show(sym: Sym | string): string {
    const s = typeof sym === 'string' ? sym : sym.s
    const info = typeof sym === 'string' ? symbolInfo(sym) : sym
    return info?.combining ? '◌' + s : s
  }

  async function insert(s: string): Promise<void> {
    const ok = await chars.insert(s)
    if (!ok) ui.toast(t('chars.noTarget'))
  }
  function keepFocus(e: Event): void {
    e.preventDefault()
  }
  function onContext(e: MouseEvent, s: string): void {
    e.preventDefault()
    chars.save(s)
  }

  // 组合区
  const composed = $derived(normalize ? chars.compose.normalize('NFC') : chars.compose)
  function appendMark(s: string): void {
    chars.compose += s
  }
  async function insertComposed(): Promise<void> {
    if (!composed) return
    await insert(composed)
  }
  async function copyComposed(): Promise<void> {
    if (!composed) return
    await navigator.clipboard.writeText(composed)
    ui.toast(t('soundChanges.copied'))
  }

  // 拖动
  function startDrag(e: PointerEvent): void {
    if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest('button,.search'))
      return
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    const start = { ...chars.pos }
    const move = (ev: PointerEvent): void => {
      chars.pos = {
        x: Math.max(0, Math.min(window.innerWidth - 200, start.x + ev.clientX - sx)),
        y: Math.max(0, Math.min(window.innerHeight - 60, start.y - (ev.clientY - sy)))
      }
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const projectPhonemes = $derived(projectState.currentLanguage?.phonemes ?? [])
  const projectScripts = $derived(
    (projectState.currentLanguage?.scripts ?? []).filter((s) => s.glyphs.length)
  )
  // 收藏的私用区字符也沿用工程内字形字体，不影响普通 IPA 字符的字体。
  function projectFont(s: string): string | undefined {
    if (!/\p{Co}/u.test(s)) return
    const contains = (sc: Script): boolean => sc.glyphs.some((g) => g.char === s)
    const local = projectScripts.find(contains)
    if (local) return fontFamilyCss(local)
    for (const language of projectState.project?.languages ?? []) {
      if (language.id === projectState.currentLanguageId) continue
      const other = language.scripts.find(contains)
      if (other) return fontFamilyCss(other)
    }
    return undefined
  }
</script>

<!-- 主按键与收藏按钮是同级元素。收藏层不占布局空间，也不会插入字符。 -->
{#snippet star(s: string)}
  {@const active = favorites.has(s)}
  {@const hint = t(active ? 'chars.removeSaved' : 'chars.saveCombo')}
  <button
    type="button"
    class="favorite"
    class:checked={active}
    data-char-favorite={s}
    title={hint}
    aria-label={hint + ' ' + show(s)}
    aria-pressed={active}
    onmousedown={keepFocus}
    onclick={() => toggleFavorite(s)}
    oncontextmenu={(e) => onContext(e, s)}
  >
    <Star size={11} fill={active ? 'currentColor' : 'none'} />
  </button>
{/snippet}

{#snippet symButton(
  s: string,
  info: Sym | undefined,
  compose = false,
  style?: string,
  description?: string
)}
  <span class="char-key">
    <button
      type="button"
      data-char-symbol={s}
      class="sym"
      {style}
      title={description || title(s, info)}
      onmousedown={keepFocus}
      onclick={() => (compose ? appendMark(s) : insert(s))}
      oncontextmenu={(e) => onContext(e, s)}
      >{style ? (/^\p{M}/u.test(s) ? '◌' + s : s) : show(info ?? s)}</button
    >
    {#if s}{@render star(s)}{/if}
  </span>
{/snippet}

{#snippet grid(items: Sym[])}
  <div class="grid">
    {#each items as s (s.s)}
      {@render symButton(s.s, s)}
    {/each}
  </div>
{/snippet}

{#if chars.open}
  <div
    class="char-panel card"
    style:left={`${chars.pos.x}px`}
    style:bottom={`${chars.pos.y}px`}
    role="dialog"
    aria-label={t('chars.title')}
  >
    <div
      class="head"
      role="toolbar"
      aria-label={t('chars.title')}
      tabindex="-1"
      onpointerdown={startDrag}
    >
      <GripHorizontal size={14} />
      <strong>{t('chars.title')}</strong>
      <label class="search row grow" data-char-search-area>
        <Search size={14} />
        <input
          class="input"
          data-char-search
          bind:value={chars.query}
          aria-label={t('chars.search')}
          placeholder={t('chars.search')}
        />
      </label>
      <button
        class="btn ghost icon sm"
        onclick={() => (chars.open = false)}
        title={t('common.close')}><X size={14} /></button
      >
    </div>

    {#if chars.query.trim()}
      {#key chars.query}
        <div class="body search-results">
          {#if projectHits.length}
            <h4>{t('chars.tabs.project')} <span class="muted">{projectHits.length}</span></h4>
            <ul class="results project-results">
              {#each projectHits.slice(0, visibleHits) as glyph (glyph)}
                {@const description = [...new Set([...glyph.readings, ...glyph.names])].join(' · ')}
                {@const source = [
                  glyph.language,
                  glyph.script.name,
                  ...glyph.categories.map(categoryLabel)
                ]
                  .filter(Boolean)
                  .join(' · ')}
                {@const codes = codepoints(glyph.char).join(' ')}
                <li data-char-script={glyph.script.id}>
                  {@render symButton(
                    glyph.char,
                    undefined,
                    false,
                    fontFamilyCss(glyph.script),
                    [description, source, codes].filter(Boolean).join('\n')
                  )}
                  <div class="grow project-detail">
                    {#if description}<span class="small" dir="auto">{description}</span>{/if}
                    <span class="small" class:muted={!!description} dir="auto">{source}</span>
                  </div>
                  <span class="small muted mono" dir="ltr">{codes}</span>
                </li>
              {/each}
            </ul>
            {#if visibleHits < projectHits.length}
              <button
                type="button"
                class="btn sm ghost more-results"
                data-char-more
                onmousedown={keepFocus}
                onclick={() => (visibleHits += 60)}>{t('chars.moreProject')}</button
              >
            {/if}
            {#if matches.length}<h4>{t('chars.builtIn')}</h4>{/if}
          {/if}
          {#if matches.length === 0 && !projectHits.length}
            <p class="muted small">{t('common.none')}</p>
          {:else if matches.length}
            <ul class="results">
              {#each matches as s (s.s)}
                <li>
                  {@render symButton(s.s, s)}
                  <span class="small">{label(s)}</span>
                  <span class="small muted mono">{codepoints(s.s).join(' ')}</span>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {/key}
    {:else}
      <div class="tabs">
        {#each CHARACTER_TABS as tb (tb)}
          <button
            class="tab"
            data-char-tab={tb}
            aria-pressed={chars.tab === tb}
            class:active={chars.tab === tb}
            onmousedown={keepFocus}
            onclick={() => (chars.tab = tb)}>{t(`chars.tabs.${tb}`)}</button
          >
        {/each}
      </div>
      {#key chars.tab}
        <div class="body">
          {#if chars.tab === 'pulmonic'}
            <div class="table-wrap">
              <table class="chart">
                <thead>
                  <tr
                    ><th></th>{#each PLACES as p (p.en)}<th scope="col" title={p.en}
                        >{featureLabel('place', p.en)}</th
                      >{/each}</tr
                  >
                </thead>
                <tbody>
                  {#each PULMONIC as row, mi (mi)}
                    <tr>
                      <th scope="row" title={MANNERS[mi].en}
                        >{featureLabel('manner', MANNERS[mi].en)}</th
                      >
                      {#each row as cell, pi (pi)}
                        <td>
                          {#if cell[0]}{@render symButton(cell[0], {
                              s: cell[0],
                              ...consonantName(mi, pi, false)
                            })}{:else}<span class="ph"></span>{/if}
                          {#if cell[1]}{@render symButton(cell[1], {
                              s: cell[1],
                              ...consonantName(mi, pi, true)
                            })}{:else}<span class="ph"></span>{/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
            <h4>{t('chars.others')}</h4>
            {@render grid(OTHER_PULMONIC)}
          {:else if chars.tab === 'nonPulmonic'}
            {#each NON_PULMONIC as g (g.en)}
              <h4 title={g.en}>{featureLabel('manner', g.en.toLowerCase())}</h4>
              {@render grid(g.items)}
            {/each}
          {:else if chars.tab === 'vowels'}
            <div class="table-wrap">
              <table class="chart">
                <thead>
                  <tr
                    ><th></th>{#each BACKNESS as b (b.en)}<th scope="col" title={b.en}
                        >{featureLabel('backness', b.en)}</th
                      >{/each}</tr
                  >
                </thead>
                <tbody>
                  {#each VOWELS as row, hi (hi)}
                    <tr>
                      <th scope="row" title={HEIGHTS[hi].en}
                        >{featureLabel('height', HEIGHTS[hi].en)}</th
                      >
                      {#each row as cell, bi (bi)}
                        <td>
                          {#if cell[0]}{@render symButton(cell[0], {
                              s: cell[0],
                              ...vowelName(hi, bi, false)
                            })}{:else}<span class="ph"></span>{/if}
                          {#if cell[1]}{@render symButton(cell[1], {
                              s: cell[1],
                              ...vowelName(hi, bi, true)
                            })}{:else}<span class="ph"></span>{/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
            <p class="small muted">{t('chars.unrounded')} · {t('chars.rounded')}</p>
            <h4>{t('chars.others')}</h4>
            {@render grid(OTHER_VOWELS)}
          {:else if chars.tab === 'diacritics'}
            <div class="grid labeled">
              {#each DIACRITICS as s (s.s)}
                <div class="cell">
                  {@render symButton(s.s, s)}
                  <span class="small muted">{i18n.locale.startsWith('zh') ? s.zh : s.en}</span>
                </div>
              {/each}
            </div>
          {:else if chars.tab === 'supra'}
            <div class="grid labeled">
              {#each SUPRASEGMENTALS as s (s.s)}
                <div class="cell">
                  {@render symButton(s.s, s)}<span class="small muted"
                    >{i18n.locale.startsWith('zh') ? s.zh : s.en}</span
                  >
                </div>
              {/each}
            </div>
          {:else if chars.tab === 'tones'}
            <div class="grid labeled">
              {#each TONES as s (s.s)}
                <div class="cell">
                  {@render symButton(s.s, s)}<span class="small muted"
                    >{i18n.locale.startsWith('zh') ? s.zh : s.en}</span
                  >
                </div>
              {/each}
            </div>
          {:else if chars.tab === 'symbols'}
            <div class="grid labeled">
              {#each SYMBOLS as s (s.s)}
                <div class="cell">
                  {@render symButton(s.s, s)}<span class="small muted"
                    >{i18n.locale.startsWith('zh') ? s.zh : s.en}</span
                  >
                </div>
              {/each}
            </div>
          {:else if chars.tab === 'latin'}
            {#each LATIN_EXTRA as g (g.en)}
              <h4>{i18n.locale.startsWith('zh') ? g.zh : g.en}</h4>
              <div class="grid">
                {#each g.items as s, i (s + i)}{@render symButton(s, undefined)}{/each}
              </div>
            {/each}
          {:else if chars.tab === 'compose'}
            <div class="compose">
              <label class="f">
                <span>{t('chars.composeBase')}</span>
                <input class="input data" bind:value={chars.compose} />
              </label>
              <div class="preview">
                <span class="char-key"
                  ><span class="glyph data">{composed || '◌'}</span>
                  {#if composed}{@render star(composed)}{/if}</span
                >
                <div class="cps">
                  <span class="small muted">{t('chars.codepoints')}</span>
                  {#each Array.from(composed) as c, i (i)}
                    <span class="cp small"
                      ><span class="mono">{codepoints(c)[0]}</span>
                      {symbolInfo(c)
                        ? i18n.locale.startsWith('zh')
                          ? symbolInfo(c)!.zh
                          : symbolInfo(c)!.en
                        : ''}</span
                    >
                  {/each}
                </div>
              </div>
              <div class="row">
                <button
                  class="btn primary sm"
                  disabled={!composed}
                  onmousedown={keepFocus}
                  onclick={insertComposed}><CornerDownLeft size={14} />{t('chars.insert')}</button
                >
                <button class="btn sm" disabled={!composed} onclick={copyComposed}
                  ><Copy size={14} />{t('chars.copy')}</button
                >
                <button class="btn sm" disabled={!composed} onclick={() => chars.save(composed)}
                  ><Star size={14} />{t('chars.saveCombo')}</button
                >
                <button class="btn ghost sm" onclick={() => (chars.compose = '')}
                  >{t('chars.clear')}</button
                >
                <label class="row small muted grow" style="justify-content:flex-end"
                  ><input type="checkbox" bind:checked={normalize} />{t('chars.normalize')}</label
                >
              </div>
              <p class="small muted">{t('chars.composeHint')}</p>
              <div class="grid labeled">
                {#each DIACRITICS as s (s.s)}
                  <div class="cell">
                    {@render symButton(s.s, s, true)}
                    <span class="small muted">{i18n.locale.startsWith('zh') ? s.zh : s.en}</span>
                  </div>
                {/each}
                {#each TONES.filter((x) => x.combining) as s (s.s)}
                  <div class="cell">
                    {@render symButton(s.s, s, true)}
                    <span class="small muted">{i18n.locale.startsWith('zh') ? s.zh : s.en}</span>
                  </div>
                {/each}
                <div class="cell">
                  {@render symButton('ː', undefined, true)}<span class="small muted"
                    >{i18n.locale.startsWith('zh') ? '长' : 'long'}</span
                  >
                </div>
              </div>
            </div>
          {:else if chars.tab === 'recent'}
            {#if ui.prefs.recentSymbols.length === 0}
              <p class="muted small">{t('chars.recentEmpty')}</p>
            {:else}
              <div class="grid">
                {#each ui.prefs.recentSymbols as s (s)}{@render symButton(
                    s,
                    undefined,
                    false,
                    projectFont(s)
                  )}{/each}
              </div>
            {/if}
          {:else if chars.tab === 'saved'}
            {#if ui.prefs.savedSymbols.length === 0}
              <p class="muted small">{t('chars.savedEmpty')}</p>
            {:else}
              <div class="grid">
                {#each ui.prefs.savedSymbols as s (s)}
                  {@render symButton(s, undefined, false, projectFont(s))}
                {/each}
              </div>
            {/if}
          {:else if chars.tab === 'project'}
            {#if projectPhonemes.length === 0 && projectScripts.length === 0}
              <p class="muted small">{t('chars.projectEmpty')}</p>
            {:else}
              {#if projectPhonemes.length}
                <p class="small muted">{t('chars.projectPhonemes')}</p>
                <div class="grid">
                  {#each projectPhonemes as p (p.id)}{@render symButton(p.symbol, undefined)}{/each}
                </div>
              {/if}
              {#each projectScripts as sc (sc.id)}
                <p class="small muted">{t('chars.projectScript')} · {sc.name}</p>
                <div class="grid">
                  {#each sc.glyphs as g (g.id)}
                    {@render symButton(
                      g.char,
                      undefined,
                      false,
                      fontFamilyCss(sc),
                      [g.value, g.name].filter(Boolean).join(' · ')
                    )}
                  {/each}
                </div>
              {/each}
            {/if}
          {/if}
        </div>
      {/key}
    {/if}
  </div>
{/if}

<style>
  .char-panel {
    position: fixed;
    z-index: 60;
    width: 640px;
    height: 460px;
    min-width: 380px;
    min-height: 260px;
    max-width: calc(100vw - 80px);
    max-height: calc(100vh - 40px);
    resize: both;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-lg);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px 6px 10px;
    border-bottom: 1px solid var(--border);
    cursor: move;
    user-select: none;
    color: var(--text-2);
  }
  .head strong {
    color: var(--text);
  }
  .search {
    gap: 6px;
    cursor: text;
    user-select: text;
  }
  .search .input {
    min-inline-size: 0;
    user-select: text;
    padding: 3px 8px;
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 6px 8px 0;
  }
  .tab {
    border: 0;
    background: transparent;
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    color: var(--text-2);
    cursor: pointer;
  }
  .tab:hover {
    background: var(--bg-hover);
  }
  .tab.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .body {
    flex: 1;
    overflow: auto;
    padding: 8px 10px 12px;
  }
  h4 {
    margin: 10px 0 4px;
    font-size: 12px;
    color: var(--text-2);
  }
  .sym {
    min-width: 34px;
    height: 32px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elev);
    font-family: var(--font-data);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
  }
  .sym:hover {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .sym:active {
    transform: translateY(1px);
  }
  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .grid.labeled {
    gap: 6px 10px;
  }
  .cell {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 150px;
  }
  .cell .small {
    max-width: 120px;
    line-height: 1.2;
  }
  .table-wrap {
    overflow-x: auto;
  }
  .chart {
    border-collapse: collapse;
    font-size: 11px;
  }
  .chart th {
    font-weight: 500;
    color: var(--text-2);
    padding: 2px 4px;
    text-align: start;
    white-space: nowrap;
  }
  .chart thead th {
    text-align: center;
    border-bottom: 1px solid var(--border);
  }
  .chart td {
    padding: 2px 3px;
    white-space: nowrap;
    border-bottom: 1px solid var(--border);
  }
  .chart td .sym {
    min-width: 30px;
    height: 28px;
    font-size: 17px;
    padding: 0 3px;
  }
  .ph {
    display: inline-block;
    width: 30px;
  }
  .results {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .results li {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .search-results h4:first-child {
    margin-block-start: 0;
  }
  .project-results {
    gap: 8px;
  }
  .project-detail {
    min-inline-size: 0;
    display: grid;
    gap: 1px;
    overflow-wrap: anywhere;
  }
  .search-results:has(.project-results) .mono {
    margin-inline-start: auto;
    max-inline-size: 34%;
    overflow-wrap: anywhere;
    text-align: end;
  }
  .project-results :global(.char-key) {
    max-inline-size: 30%;
  }
  .project-results :global(.sym) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more-results {
    margin-block-start: 5px;
  }
  .compose {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .f {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-width: 320px;
  }
  .f > span {
    font-size: 12px;
    color: var(--text-2);
  }
  .preview {
    display: flex;
    gap: 16px;
    align-items: center;
  }
  .glyph {
    font-size: 48px;
    line-height: 1;
    min-width: 72px;
    text-align: center;
    padding: 8px;
    border: 1px dashed var(--border);
    border-radius: var(--radius);
  }
  .cps {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .char-key {
    position: relative;
    display: inline-flex;
    flex: none;
  }
  .favorite {
    position: absolute;
    inset-block-start: -1px;
    inset-inline-end: -1px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    inline-size: 14px;
    block-size: 14px;
    border-radius: 4px;
    color: var(--accent-text);
    background: var(--bg-elev);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
  }
  .char-key:hover .favorite,
  .favorite:focus-visible {
    opacity: 1;
    pointer-events: auto;
  }
  .favorite:hover,
  .favorite:focus-visible {
    background: var(--accent-soft);
    outline: 1px solid var(--accent);
  }
  .favorite.checked {
    color: var(--accent-text);
  }
</style>
