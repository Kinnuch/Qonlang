<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '$lib/i18n/index.svelte'
  import type { GlyphDrawing } from '$lib/core/model'
  import {
    drawingFromGlyphRaster,
    glyphRaster,
    isGlyphSvg,
    readGlyphImage,
    type GlyphRaster
  } from '$lib/script/glyphRaster'
  import GlyphDrawingPreview from './GlyphDrawingPreview.svelte'

  interface Row {
    filename: string
    name: string
    value: string
    thumbnail: string
    raster?: GlyphRaster
    error?: 'imageTooLarge' | 'imageUnreadable'
    threshold: number
    inverted: boolean
    selected: boolean
    drawing: GlyphDrawing | null
  }
  let {
    files,
    onconfirm,
    oncancel
  }: {
    files: File[]
    onconfirm: (items: { drawing: GlyphDrawing; name: string; value: string }[]) => void
    oncancel: () => void
  } = $props()
  let rows = $state.raw<Row[]>([])
  let active = $state(0)
  const row = $derived(rows[active])
  const selected = $derived(rows.filter((item) => item.selected && item.drawing))
  const complete = $derived(files.length === rows.length)
  onMount(() => {
    let cancelled = false
    // 顺序解码，避免同时为一批原始大图分配全尺寸位图。
    async function load(): Promise<void> {
      for (const file of files) {
        const item: Row = {
          filename: file.name,
          name: file.name.replace(/\.[^.]+$/, ''),
          value: '',
          thumbnail: '',
          threshold: 0,
          inverted: false,
          selected: true,
          drawing: null
        }
        try {
          const canvas = await readGlyphImage(file)
          if (cancelled) return
          const { width, height } = canvas
          const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height)
          item.raster = glyphRaster(width, height, pixels.data, isGlyphSvg(file))
          item.threshold = item.raster.threshold
          item.thumbnail = canvas.toDataURL('image/webp', 0.86)
          item.drawing = drawingFromGlyphRaster(item.raster, item.threshold)
        } catch (err) {
          item.error =
            err instanceof Error && err.message === 'IMAGE_TOO_LARGE'
              ? 'imageTooLarge'
              : 'imageUnreadable'
          item.selected = false
        }
        if (cancelled) return
        rows = [...rows, item]
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  })

  function update(index: number, fields: Partial<Row>): void {
    const entry = { ...rows[index], ...fields }
    if (entry.raster && ('threshold' in fields || 'inverted' in fields))
      entry.drawing = drawingFromGlyphRaster(entry.raster, entry.threshold, entry.inverted)
    rows = rows.map((item, i) => (i === index ? entry : item))
  }
  function confirm(): void {
    if (!complete || !selected.length) return
    onconfirm(
      selected.map((item) => ({
        drawing: item.drawing!,
        name: item.name.trim(),
        value: item.value.trim()
      }))
    )
  }
</script>

<section class="card image-import" data-glyph-image-preview>
  {#if files.length > 1 || !complete}
    <div class="small muted" role="status">
      {t('glyphPad.batchCount', { n: selected.length, total: files.length })}
    </div>
    <div class="file-list">
      {#each rows as item, i (i)}
        <div class="item" class:active={i === active}>
          <input
            type="checkbox"
            aria-label={item.filename}
            disabled={!!item.error}
            checked={item.selected}
            onchange={(e) => update(i, { selected: e.currentTarget.checked })}
          />
          <button
            type="button"
            class="btn ghost sm"
            onclick={() => (active = i)}
            aria-pressed={i === active}
            data-image-row={i}
          >
            <span>{item.filename}</span>
            {#if !item.drawing}<small class="error"
                >{item.error ? t('glyphPad.batchReadError') : t('glyphPad.batchBlank')}</small
              >{/if}
          </button>
        </div>
      {/each}
    </div>
  {/if}
  {#if row?.error}
    <p role="alert" class="small error">{t(`glyphPad.${row.error}`)}</p>
  {:else if row}
    <div class="samples">
      <figure>
        <figcaption>{t('glyphPad.sourceImage')}</figcaption>
        <img src={row.thumbnail} alt={row.filename} />
      </figure>
      <figure>
        <figcaption>{t('glyphPad.outlinePreview')}</figcaption>
        {#if row.drawing}<GlyphDrawingPreview drawing={row.drawing} label={row.name} />{:else}<span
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
        value={row.threshold}
        oninput={(e) => update(active, { threshold: e.currentTarget.valueAsNumber })}
        data-image-threshold
      />
    </label>
    <label class="row small"
      ><input
        type="checkbox"
        checked={row.inverted}
        onchange={(e) => update(active, { inverted: e.currentTarget.checked })}
        data-image-invert
      />{t('glyphPad.invertImage')}</label
    >
    <label class="field"
      >{t('common.name')}
      <input
        class="input"
        value={row.name}
        oninput={(e) => update(active, { name: e.currentTarget.value })}
        data-image-name
      /></label
    >
    <label class="field"
      >{t('script.value')}
      <input
        class="input data"
        value={row.value}
        oninput={(e) => update(active, { value: e.currentTarget.value })}
        data-image-transcription
      /></label
    >
  {/if}
  <div class="row buttons">
    <button class="btn sm" onclick={oncancel}>{t('common.cancel')}</button>
    <button
      class="btn primary sm"
      disabled={!complete || !selected.length}
      data-glyph-image-confirm
      onclick={confirm}>{t('script.importFontRun')}</button
    >
  </div>
</section>

<style>
  .file-list {
    overflow: auto;
    max-height: 160px;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 5px;
    padding-inline: 4px;
    border-radius: var(--radius-sm);
  }
  .item.active {
    background: var(--accent-soft);
  }
  .item button {
    flex: 1;
    min-width: 0;
    justify-content: space-between;
  }
  .item span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .error {
    color: var(--danger);
  }
  .item small {
    flex-shrink: 0;
  }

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
