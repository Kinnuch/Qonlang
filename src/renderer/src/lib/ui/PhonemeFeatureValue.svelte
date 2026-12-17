<script lang="ts">
  import { dimensionLabel, featureKey, featureLabel } from '$lib/ipa/featureLabels'
  import { i18n } from '$lib/i18n/index.svelte'
  let {
    dimension,
    value,
    suggestions,
    disabled,
    onchange
  }: {
    dimension: string
    value: string
    suggestions: string[]
    disabled: boolean
    onchange: (value: string) => void
  } = $props()
  const listId = $props.id()
  // 输入中先保留光标和原文，避免输入 “nasal …” 等自定义值时半途被翻译。
  let draft = $state<{ text: string; raw: string; locale: string } | null>(null)
  function update(e: Event & { currentTarget: HTMLInputElement }): void {
    const text = e.currentTarget.value
    const raw = featureKey(dimension, text)
    draft = { text, raw, locale: i18n.locale }
    if (value !== raw) onchange(raw)
  }
</script>

<input
  class="input"
  data-phoneme-feature-value={dimension}
  aria-label={dimensionLabel(dimension)}
  title={value}
  list={listId}
  value={draft && draft.raw === value && draft.locale === i18n.locale
    ? draft.text
    : featureLabel(dimension, value)}
  oninput={update}
  onblur={() => (draft = null)}
  {disabled}
/>
<datalist id={listId}>
  {#each suggestions as item (item)}
    <option value={featureLabel(dimension, item)} title={item}></option>
  {/each}
</datalist>
