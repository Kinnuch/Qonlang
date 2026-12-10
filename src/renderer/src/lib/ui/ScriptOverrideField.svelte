<script lang="ts">
  import type { Script } from '$lib/core/model'
  import { t } from '$lib/i18n/index.svelte'
  import { fontCss, fontFamilyCss, isVertical } from '$lib/script/fonts'
  import ScriptText from './ScriptText.svelte'

  let {
    script,
    value,
    placeholder,
    output,
    readOnly,
    onedit
  }: {
    script: Script
    value: string
    placeholder: string
    output: string
    readOnly: boolean
    onedit: (value: string) => void
  } = $props()
  const uid = $props.id()
  const dir = $derived(script.direction === 'rtl' ? 'rtl' : 'ltr')
</script>

<div class="input writing-field" data-script-override-field={script.id}>
  <textarea
    class="raw"
    id={uid}
    rows="1"
    {dir}
    style={fontFamilyCss(script)}
    aria-label={script.name}
    title={t('script.overrideHint')}
    readonly={readOnly}
    {value}
    {placeholder}
    oninput={(event) => onedit(event.currentTarget.value)}
  ></textarea>
  {#if output}
    <label
      class="rendered"
      class:automatic={!value}
      for={uid}
      {dir}
      style={fontCss(script)}
      title={t('script.overrideHint')}
      data-script-override-display
      ><ScriptText {script} text={output} preview={!isVertical(script)} /></label
    >
  {/if}
</div>

<style>
  .writing-field {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    width: 100%;
    font-size: calc(22px * var(--corpus-text-scale, 1));
    line-height: 1.3;
  }
  .writing-field:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .raw {
    display: block;
    width: 100%;
    min-width: 0;
    min-height: 1lh;
    max-height: 40vh;
    field-sizing: content;
    padding: 0;
    border: 0;
    outline: 0;
    resize: none;
    font: inherit;
    color: inherit;
    background: transparent;
    overflow-wrap: anywhere;
  }
  /* 可见的排版本身就是输入标签；键盘聚焦后在同一边框内编辑原字符。 */
  .writing-field:has(.rendered :global([data-script-text])):not(:focus-within) .raw {
    position: absolute;
    width: 1px;
    height: 1px;
    min-height: 0;
    opacity: 0;
    pointer-events: none;
  }
  .rendered {
    display: block;
    min-width: 0;
    max-width: 100%;
    max-height: 45vh;
    overflow: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    user-select: text;
    cursor: text;
  }
  .rendered.automatic {
    color: var(--text-3);
  }
  .rendered:not(:has(:global([data-script-text]))) {
    display: none;
  }
  .writing-field:focus-within .rendered {
    margin-block-start: 4px;
    border-block-start: 1px solid var(--border);
    padding-block-start: 4px;
  }
</style>
