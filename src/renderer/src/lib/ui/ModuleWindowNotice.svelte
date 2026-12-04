<script lang="ts">
  import { moduleWindows } from '$lib/state/moduleWindows.svelte'
  import { t } from '$lib/i18n/index.svelte'
</script>

{#if moduleWindows.isClient && (!moduleWindows.connected || moduleWindows.conflict)}
  <div
    class="module-notice card"
    role="alert"
    data-module-sync-conflict={moduleWindows.conflict || undefined}
    data-module-recovery={!moduleWindows.connected || undefined}
  >
    <strong
      >{t(
        moduleWindows.connected ? 'moduleWindows.conflictTitle' : 'moduleWindows.disconnected'
      )}</strong
    >
    <p>
      {t(moduleWindows.connected ? 'moduleWindows.conflictBody' : 'moduleWindows.recoveryBody')}
    </p>
    <div class="row wrap">
      {#if moduleWindows.connected}
        <button class="btn sm" data-module-keep-mine onclick={() => moduleWindows.keepMine()}
          >{t('moduleWindows.keepMine')}</button
        >
        <button class="btn sm" data-module-use-latest onclick={() => moduleWindows.useLatest()}
          >{t('moduleWindows.useLatest')}</button
        >
      {/if}
      <button class="btn sm" data-module-recovery-save onclick={() => moduleWindows.saveRecovery()}
        >{t('moduleWindows.recovery')}</button
      >
    </div>
  </div>
{/if}

<style>
  .module-notice {
    position: fixed;
    z-index: 1700;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    width: min(600px, calc(100vw - 24px));
    padding: 14px;
    background: var(--bg-elev);
    border-color: var(--warning, var(--accent));
    box-shadow: var(--shadow-lg);
  }
  p {
    margin: 8px 0;
    white-space: pre-line;
  }
</style>
