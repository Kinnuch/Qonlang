<script lang="ts">
  import { t } from '$lib/i18n/index.svelte'
  import { validSoundFeatureName } from '$lib/core/soundFeatures'
  import HelpDot from './HelpDot.svelte'
  let {
    sign = $bindable<'+' | '-'>('+'),
    name = $bindable(''),
    members = $bindable(''),
    disabled = false
  }: { sign?: '+' | '-'; name?: string; members?: string; disabled?: boolean } = $props()
</script>

<div class="feature-fields">
  <label
    ><span>{t('stressRule.featureSign')}</span><select
      class="select"
      data-feature-sign
      bind:value={sign}
      {disabled}
    >
      <option value="+">{t('stressRule.featurePlus')}</option><option value="-"
        >{t('stressRule.featureMinus')}</option
      >
    </select></label
  >
  <label
    ><span>{t('stressRule.featureName')}</span><input
      class="input"
      data-feature-name
      bind:value={name}
      {disabled}
      aria-invalid={!!name.trim() && !validSoundFeatureName(name.trim())}
    /></label
  >
  <label class="grow"
    ><span
      >{t('stressRule.featureMembers')}<HelpDot tip={t('soundDefinitionScope.membersHint')} /></span
    >
    <input
      class="input data"
      data-feature-members
      bind:value={members}
      {disabled}
      placeholder="ph th kh"
    /></label
  >
</div>
{#if name.trim() && !validSoundFeatureName(name.trim())}<span class="small error" role="alert"
    >{t('soundDefinitionScope.invalidName')}</span
  >{/if}

<style>
  .feature-fields {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-inline-size: 110px;
  }
  label.grow {
    flex: 1;
    min-inline-size: 160px;
  }
  label > span {
    color: var(--text-2);
    font-size: 12px;
  }
  .error {
    color: var(--danger);
  }
</style>
