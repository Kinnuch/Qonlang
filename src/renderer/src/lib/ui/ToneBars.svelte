<script lang="ts">
  import type { Language, Project } from '$lib/core/model'
  import type { ToneRealization } from '$lib/core/toneFlow'
  import {
    alignToneBars,
    toneBarsIPA,
    toneBarGeometry,
    type ToneBarStroke,
    type ToneBarDrop
  } from '$lib/core/toneBars'
  import { displayStressSymbols, stressSymbols } from '$lib/core/stressSymbols'
  import { ui } from '$lib/state/ui.svelte'
  let {
    ipa,
    result,
    language,
    project
  }: { ipa: string; result: ToneRealization; language: Language; project?: Project } = $props()
  const text = $derived(
    displayStressSymbols(toneBarsIPA(ipa, result), stressSymbols(language, project)).trim()
  )
  const alignment = $derived(alignToneBars(text, result))
  const prefix = $derived(
    ui.prefs.pronBrackets === 'none' ? '' : ui.prefs.pronBrackets === 'bracket' ? '[' : '/'
  )
  const suffix = $derived(
    ui.prefs.pronBrackets === 'none' ? '' : ui.prefs.pronBrackets === 'bracket' ? ']' : '/'
  )
  let root = $state<HTMLSpanElement>(),
    body = $state<HTMLSpanElement>(),
    baseline = $state<HTMLSpanElement>(),
    padding = $state(6),
    paddingEnd = $state(1)
  let layout = $state<{
    width: number
    height: number
    bars: ToneBarStroke[]
    drops: ToneBarDrop[]
  }>({ width: 0, height: 0, bars: [], drops: [] })
  $effect(() => {
    const host = root,
      label = body,
      mark = baseline,
      current = alignment
    if (!host || !label || !mark) return
    let frame = 0,
      disposed = false
    const canvas = document.createElement('canvas'),
      context = canvas.getContext('2d')
    const measure = (): void => {
      frame = 0
      if (disposed || !host.isConnected || !label.isConnected) return
      const rect = host.getBoundingClientRect(),
        style = getComputedStyle(host)
      const width = parseFloat(style.width) || host.offsetWidth,
        height = parseFloat(style.height) || host.offsetHeight
      if (!width || !height) return
      const sx = rect.width / width,
        sy = rect.height / height
      const node = [...label.childNodes].find(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent === text
      )
      if (!node || node.textContent !== text) {
        layout = { width, height, bars: [], drops: [] }
        return
      }
      const font = getComputedStyle(label)
      if (context)
        context.font = `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`
      const metrics = context?.measureText(text)
      const ascent = metrics?.actualBoundingBoxAscent ?? parseFloat(font.fontSize) * 0.8
      const descent = metrics?.actualBoundingBoxDescent ?? parseFloat(font.fontSize) * 0.2
      const inkTop = (mark.getBoundingClientRect().top - rect.top) / sy - ascent
      const rtl = font.direction === 'rtl'
      const boxes = current.units.map((unit) => {
        const range = document.createRange()
        range.setStart(node, unit.start)
        range.setEnd(node, unit.end)
        const bounds = range.getBoundingClientRect()
        return { left: (bounds.left - rect.left) / sx, right: (bounds.right - rect.left) / sx, rtl }
      })
      const geometry = toneBarGeometry(current, boxes, inkTop)
      // 为叠加附标和不同字体保留真正的字面上沿，避免上横线被滚动区裁掉。
      const oldPadding = parseFloat(style.paddingTop) || 0,
        needed = Math.max(6, oldPadding + 1 - geometry.minY)
      const oldEnd = parseFloat(style.paddingBottom) || 0
      const inkBottom = (mark.getBoundingClientRect().top - rect.top) / sy + descent
      const neededEnd = Math.max(1, inkBottom + 1 - (height - oldEnd))
      if (Math.abs(needed - oldPadding) > 0.25 || Math.abs(neededEnd - oldEnd) > 0.25) {
        padding = needed
        paddingEnd = neededEnd
        return
      }
      layout = { width, height, bars: geometry.bars, drops: geometry.drops }
    }
    const schedule = (): void => {
      if (!frame && !disposed) frame = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(host)
    observer.observe(label)
    window.addEventListener('resize', schedule)
    document.fonts.addEventListener('loadingdone', schedule)
    void document.fonts.ready.then(schedule)
    schedule()
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      document.fonts.removeEventListener('loadingdone', schedule)
    }
  })
</script>

<span
  class="data tone-bars"
  data-tone-bars
  data-tone-bars-aligned={alignment.aligned}
  bind:this={root}
  style:padding-block-start={`${padding}px`}
  style:padding-block-end={`${paddingEnd}px`}
  dir="ltr"
  ><span>{prefix}</span><span class="tone-bars-body" data-tone-bars-ipa bind:this={body} dir="auto"
    >{text}<span class="baseline" bind:this={baseline} aria-hidden="true"></span></span
  ><span>{suffix}</span><svg
    class="overlay"
    aria-hidden="true"
    width={layout.width}
    height={layout.height}
    viewBox={`0 0 ${layout.width} ${layout.height}`}
    ><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="butt"
      >{#each layout.bars as bar, i (i)}<line
          data-tone-bar-unit={bar.bridge ? undefined : bar.unit}
          data-tone-bar-bridge={bar.bridge ? true : undefined}
          data-tone-bar-level={bar.level}
          x1={bar.x1}
          x2={bar.x2}
          y1={bar.y}
          y2={bar.y}
        />{/each}{#each layout.drops as drop, i (i)}<line
          data-tone-drop-unit={drop.unit}
          x1={drop.x}
          x2={drop.x}
          y1={drop.y1}
          y2={drop.y2}
        />{/each}</g
    ></svg
  ></span
>

<style>
  .tone-bars {
    position: relative;
    display: inline-block;
    box-sizing: border-box;
    white-space: pre;
    line-height: 1.35;
    color: var(--text);
    font-size: 14px;
    unicode-bidi: isolate;
  }
  .tone-bars-body {
    display: inline-block;
  }
  .baseline {
    display: inline-block;
    inline-size: 0;
    block-size: 0;
    vertical-align: baseline;
  }
  .overlay {
    position: absolute;
    inset-inline-start: 0;
    inset-block-start: 0;
    overflow: visible;
    pointer-events: none;
    color: var(--accent);
  }
</style>
