<script lang="ts">
  import type { Glyph, GlyphMarkPosition } from '$lib/core/model'
  import { GLYPH_MARK_POSITIONS, validGlyphMark } from '$lib/script/glyphMarks'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  let {
    glyph,
    disabled = false,
    onchange
  }: { glyph: Glyph; disabled?: boolean; onchange: () => void } = $props()
  const mark = $derived(validGlyphMark(glyph.mark) ? glyph.mark : undefined)
  function setPosition(position: string): void {
    if (disabled) return
    if (!position) delete glyph.mark
    else if (GLYPH_MARK_POSITIONS.includes(position as GlyphMarkPosition))
      glyph.mark = { ...mark, position: position as GlyphMarkPosition }
    onchange()
  }
  function setOffset(axis: 'x' | 'y', value: number): void {
    if (disabled || !mark || !Number.isFinite(value)) return
    glyph.mark = { ...mark, [axis]: value }
    onchange()
  }
</script>

<div class="field" data-glyph-mark-settings>
  <label for="glyph-mark-position"
    >{t('glyphMarks.position')}<HelpDot tip={t('glyphMarks.help')} /></label
  >
  <select
    id="glyph-mark-position"
    class="select"
    {disabled}
    value={mark?.position ?? ''}
    onchange={(e) => setPosition(e.currentTarget.value)}
  >
    <option value="">{t('glyphMarks.normal')}</option>
    {#each GLYPH_MARK_POSITIONS as position (position)}<option value={position}
        >{t(`glyphMarks.${position}`)}</option
      >{/each}
  </select>
  {#if mark}
    <div class="offsets">
      {#each ['x', 'y'] as axis (axis)}
        <label
          ><span>{t(axis === 'x' ? 'glyphMarks.horizontal' : 'glyphMarks.vertical')}</span>
          <input
            type="number"
            step="0.05"
            class="input"
            {disabled}
            value={axis === 'x' ? (mark.x ?? 0) : (mark.y ?? 0)}
            data-glyph-mark-offset={axis}
            onchange={(e) =>
              setOffset(
                axis === 'x' ? 'x' : 'y',
                e.currentTarget.value === '' ? 0 : e.currentTarget.valueAsNumber
              )}
          />
        </label>
      {/each}
    </div>
  {/if}
</div>

<style>
  .offsets {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .offsets label {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  .offsets input {
    width: 100%;
  }
</style>
