<script lang="ts">
  import type { Language } from '$lib/core/model'
  import type { MorphemeToneAssignment, ToneRepeat } from '$lib/core/toneModel'
  import { t } from '$lib/i18n/index.svelte'
  import ToneSequenceEditor from './ToneSequenceEditor.svelte'
  import HelpDot from './HelpDot.svelte'
  let {
    language,
    value,
    onchange,
    disabled = false
  }: {
    language: Language
    value: MorphemeToneAssignment | undefined
    onchange: (v: MorphemeToneAssignment | undefined) => void
    disabled?: boolean
  } = $props()
</script>

{#if language.prosody.toneSystem?.enabled && ['pitch', 'tone'].includes(language.prosody.type)}<section
    class="morph-tone"
    data-morpheme-tone
  >
    <label class="row check"
      ><input
        type="checkbox"
        checked={!!value}
        {disabled}
        onchange={(e) =>
          onchange(e.currentTarget.checked ? { tones: [], repeat: 'none' } : undefined)}
      />{t('toneFlow.morphemeTone')}<HelpDot tip={t('toneFlow.morphemeHint')} /></label
    >{#if value}<ToneSequenceEditor
        value={value.tones}
        phonemes={language.prosody.toneSystem.phonemes}
        {disabled}
        onchange={(tones) => onchange({ ...value!, tones })}
      /><label class="row small"
        >{t('toneFlow.repeat')}<select
          class="select"
          value={value.repeat}
          {disabled}
          onchange={(e) => onchange({ ...value!, repeat: e.currentTarget.value as ToneRepeat })}
          >{#each ['none', 'last', 'cycle'] as v (v)}<option value={v}
              >{t(`toneFlow.repeats.${v}`)}</option
            >{/each}</select
        ></label
      >{/if}
  </section>{/if}

<style>
  .morph-tone {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
</style>
