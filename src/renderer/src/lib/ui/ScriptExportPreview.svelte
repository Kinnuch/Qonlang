<script lang="ts">
  import ScriptText from '$lib/ui/ScriptText.svelte'
  import type { Script } from '$lib/core/model'
  import type { Interlinear } from '$lib/engine/gloss'
  import { fontFamilyCss, mixedFontCss } from '$lib/script/fonts'
  import { scriptPreviewParts } from '$lib/script/exportPreview'

  let {
    text,
    scripts,
    interlinear = undefined
  }: {
    text: string
    scripts: Script[]
    interlinear?: Interlinear
  } = $props()
  const newline = '\n'
  const parts = $derived(scriptPreviewParts(text, interlinear?.scripts ?? []))
  const scriptRows = $derived(parts.scripts)
  const scriptById = $derived(new Map(scripts.map((script) => [script.id, script])))
</script>

<!-- 单个 pre 保持真实文本与换行。只给文字行加字体，不插入可复制的装饰文字。 -->
<pre
  class="out"
  style={interlinear ? undefined : mixedFontCss(scripts)}
  data-script-export-preview>{#if scriptRows.length}{#each scriptRows as row (row.scriptId)}{@const script =
        scriptById.get(row.scriptId)}<span
        data-export-script={row.scriptId}
        style={script ? fontFamilyCss(script) : ''}
        dir={script?.direction === 'rtl' ? 'rtl' : undefined}
        ><ScriptText {script} text={row.text} /></span
      >{newline}{/each}{parts.tail}{:else}{text}{/if}</pre>

<style>
  .out {
    margin: 6px 0 0;
    padding: 8px 10px;
    background: var(--bg-sunken);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.8;
    white-space: pre;
    max-height: 220px;
    overflow: auto;
    direction: ltr;
  }
  [data-export-script] {
    unicode-bidi: isolate;
    vertical-align: top;
  }
</style>
