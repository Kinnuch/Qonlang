<script lang="ts">
  import type { Script } from '$lib/core/model'
  import { layoutScriptText, scriptPartsHtml } from '$lib/script/glyphMarks'
  import { fontCss } from '$lib/script/fonts'
  import { projectState } from '$lib/state/project.svelte'
  import { copyScriptSelection } from './scriptTextSelection'
  let {
    script,
    text,
    preview = false
  }: { script?: Script | null; text: string; preview?: boolean } = $props()
  const parts = $derived.by(() => {
    void projectState.revision
    return script ? layoutScriptText(script, text) : null
  })
</script>

{#if !preview || parts}<span
    style:font-kerning={script?.importedKerning && !script.projectKerningLookups?.length
      ? 'none'
      : undefined}
    data-script-text={script ? '' : undefined}
    data-script-input-preview={preview ? '' : undefined}
    style={preview && script ? fontCss(script) : undefined}
    dir={preview && script ? (script.direction === 'rtl' ? 'rtl' : 'ltr') : undefined}
    oncopy={parts ? copyScriptSelection : undefined}
    >{#if parts}{@html scriptPartsHtml(parts)}{:else}{text}{/if}</span
  >{/if}
