<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import type { GlyphDrawing } from '$lib/core/model'
  import { drawingFromGlyphRaster, type GlyphRaster } from '$lib/script/glyphRaster'
  import GlyphDrawingPreview from './GlyphDrawingPreview.svelte'
  let {
    raster,
    thumbnail,
    filename,
    onconfirm,
    oncancel
  }: {
    raster: GlyphRaster
    thumbnail: string
    filename: string
    onconfirm: (drawing: GlyphDrawing, name: string, value: string) => void
    oncancel: () => void
  } = $props()
  let threshold = $state(untrack(() => raster.threshold))
  let name = $state(untrack(() => filename.replace(/\.[^.]+$/, '')))
  let value = $state('')
  let inverted = $state(false)
  const drawing = $derived(drawingFromGlyphRaster(raster, threshold, inverted))
</script>

<section class="card image-import" data-glyph-image-preview>
  <div class="samples">
    <figure>
      <figcaption>{t('glyphPad.sourceImage')}</figcaption>
      <img src={thumbnail} alt={filename} />
    </figure>
    <figure>
      <figcaption>{t('glyphPad.outlinePreview')}</figcaption>
      {#if drawing}<GlyphDrawingPreview {drawing} label={name} />{:else}<span
          class="small muted"
          role="status">{t('glyphPad.noImageInk')}</span
        >{/if}
    </figure>
  </div>
  <label class="field"
    >{t('glyphPad.imageThreshold')}
    <input
      type="range"
      min="0"
      max="254"
      step="1"
      bind:value={threshold}
      data-image-threshold
    /></label
  >
  <label class="row small"
    ><input type="checkbox" bind:checked={inverted} data-image-invert />{t(
      'glyphPad.invertImage'
    )}</label
  >
  <label class="field"
    >{t('common.name')} <input class="input" bind:value={name} data-image-name /></label
  >
  <label class="field"
    >{t('script.value')} <input class="input data" bind:value data-image-transcription /></label
  >
  <div class="row buttons">
    <button class="btn sm" onclick={oncancel}>{t('common.cancel')}</button>
    <button
      class="btn primary sm"
      disabled={!drawing}
      data-glyph-image-confirm
      onclick={() => {
        if (drawing) onconfirm(drawing, name.trim(), value.trim())
      }}>{t('script.importFontRun')}</button
    >
  </div>
</section>

<style>
  .image-import {
    display: grid;
    gap: 10px;
    padding: 12px;
  }
  .samples {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  figure {
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 4px;
    min-width: 0;
    margin: 0;
    padding: 6px;
    background: var(--bg-elev);
    border-radius: var(--radius-sm);
  }
  figcaption {
    font-size: 12px;
    color: var(--text-2);
  }
  img {
    height: 72px;
    width: 100%;
    object-fit: contain;
  }
  .field {
    display: grid;
    gap: 3px;
  }
  .buttons {
    justify-content: flex-end;
  }
</style>
