<script lang="ts">
  import { Plus, X } from '@lucide/svelte'
  import type { Glyph, Script } from '$lib/core/model'
  import { t } from '$lib/i18n/index.svelte'
  import { fontFamilyCss } from '$lib/script/fonts'
  import {
    GLYPH_GAP_MIN,
    GLYPH_GAP_MAX,
    setScriptKerning,
    validGlyphGap
  } from '$lib/script/spacing'
  import HelpDot from './HelpDot.svelte'

  let { script, readOnly, onchange }: { script: Script; readOnly: boolean; onchange: () => void } =
    $props()
  const uid = $props.id()
  let left = $state(''),
    right = $state(''),
    amount = $state<number>()
  let choosing = $state<'left' | 'right' | null>(null)
  const pairs = $derived(script.kerningPairs ?? [])
  const glyphFont = $derived(fontFamilyCss(script))
  // 用字符、名称或转写值找字；避免导入大型字体后一次展开几千项。
  const choices = $derived.by(() => {
    if (!choosing) return []
    const query = (choosing === 'left' ? left : right).trim().toLowerCase()
    const choices: Glyph[] = []
    for (const g of script.glyphs) {
      if (
        !g.char ||
        (query && ![g.char, g.name, g.value].some((v) => v.toLowerCase().includes(query)))
      )
        continue
      choices.push(g)
      if (choices.length === 60) break
    }
    return choices
  })
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  function validChar(text: string): boolean {
    const char = text.trim()
    return (
      !!char &&
      !/\s/u.test(char) &&
      (Array.from(graphemes.segment(char)).length === 1 ||
        script.glyphs.some((g) => g.char === char))
    )
  }
  const ready = $derived(
    !readOnly && validChar(left) && validChar(right) && validGlyphGap(amount) && amount !== 0
  )
  function save(): void {
    if (!ready || amount === undefined) return
    setScriptKerning(script, left, right, amount)
    left = ''
    right = ''
    amount = undefined
    onchange()
  }
</script>

<fieldset class="spacing" data-script-spacing>
  <legend>{t('script.textSpacing')}</legend>
  <div class="field">
    <label for={uid + '-tracking'}
      >{t('script.letterSpacing')} <HelpDot tip={t('script.letterSpacingHint')} /></label
    >
    <input
      id={uid + '-tracking'}
      data-script-letter-spacing
      class="input"
      type="number"
      min={GLYPH_GAP_MIN}
      max={GLYPH_GAP_MAX}
      step="0.01"
      value={validGlyphGap(script.letterSpacing) ? script.letterSpacing : 0}
      disabled={readOnly}
      onchange={(e) => {
        const n = e.currentTarget.valueAsNumber
        if (readOnly) return
        if (!e.currentTarget.value && !e.currentTarget.validity.badInput)
          delete script.letterSpacing
        else if (validGlyphGap(n)) {
          if (n) script.letterSpacing = n
          else delete script.letterSpacing
        } else {
          e.currentTarget.value = String(script.letterSpacing ?? 0)
          return
        }
        onchange()
      }}
    />
  </div>
  <div class="field">
    <span class="small muted"
      >{t('script.pairKerning')} <HelpDot tip={t('script.pairKerningHint')} /></span
    >
    <div class="pairs">
      <span class="small muted">{t('script.pairFirst')}</span>
      <span class="small muted">{t('script.pairSecond')}</span>
      <span class="small muted">{t('script.pairAmount')}</span><span></span>
      {#each pairs as pair (JSON.stringify([pair.left, pair.right]))}
        <span class="glyph" style={glyphFont}>{pair.left}</span><span
          class="glyph"
          style={glyphFont}>{pair.right}</span
        >
        <input
          class="input"
          data-kerning-value
          type="number"
          min={GLYPH_GAP_MIN}
          max={GLYPH_GAP_MAX}
          step="0.01"
          value={pair.adjustment}
          aria-label={t('script.pairAmount')}
          disabled={readOnly}
          onchange={(e) => {
            if (readOnly) return
            const n = e.currentTarget.valueAsNumber
            if (!validGlyphGap(n)) {
              e.currentTarget.value = String(pair.adjustment)
              return
            }
            setScriptKerning(script, pair.left, pair.right, n)
            onchange()
          }}
        />
        <button
          class="btn icon ghost sm"
          aria-label={t('common.delete')}
          title={t('common.delete')}
          disabled={readOnly}
          onclick={() => {
            setScriptKerning(script, pair.left, pair.right, 0)
            onchange()
          }}><X size={14} /></button
        >
      {/each}
      <input
        class="input"
        data-kerning-first
        style={glyphFont}
        list={uid + '-glyphs'}
        bind:value={left}
        aria-label={t('script.pairFirst')}
        disabled={readOnly}
        onfocus={() => (choosing = 'left')}
        onblur={() => (choosing = null)}
      />
      <input
        class="input"
        data-kerning-second
        style={glyphFont}
        list={uid + '-glyphs'}
        bind:value={right}
        aria-label={t('script.pairSecond')}
        disabled={readOnly}
        onfocus={() => (choosing = 'right')}
        onblur={() => (choosing = null)}
      />
      <input
        class="input"
        data-kerning-amount
        type="number"
        min={GLYPH_GAP_MIN}
        max={GLYPH_GAP_MAX}
        step="0.01"
        bind:value={amount}
        aria-label={t('script.pairAmount')}
        placeholder="−0.05"
        disabled={readOnly}
      />
      <button
        class="btn icon ghost sm"
        data-add-kerning
        aria-label={t('script.savePair')}
        title={t('script.savePair')}
        disabled={!ready}
        onclick={save}><Plus size={15} /></button
      >
    </div>
  </div>
  <datalist id={uid + '-glyphs'}
    >{#each choices as g (g.id)}<option value={g.char}
        >{[g.name, g.value].filter(Boolean).join(' · ')}</option
      >{/each}</datalist
  >
</fieldset>

<style>
  .spacing {
    min-inline-size: 0;
    margin: 12px 0 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-block-end: 4px;
    padding: 0;
    font-size: 12px;
    color: var(--text-2);
  }
  .pairs {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(5.25em, 1.15fr) auto;
    gap: 4px;
    align-items: center;
  }
  .pairs .input {
    width: 100%;
    min-width: 0;
  }
  .glyph {
    overflow-wrap: anywhere;
    text-align: center;
  }
</style>
