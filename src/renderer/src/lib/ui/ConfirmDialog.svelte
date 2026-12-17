<script lang="ts">
  /** 危险操作的确认框（清空数据这类）：ui.confirm(标题, 说明, 按钮文字) 调用，确认了才返回 true。 */
  import McpReviewDialog from './McpReviewDialog.svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { t } from '$lib/i18n/index.svelte'

  function done(ok: boolean): void {
    const req = ui.confirmReq
    if (!req) return
    ui.confirmReq = null
    req.resolve(ok)
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      done(false)
    }
  }
  /** 几选一的对话框（ui.choose）：挑一项、Esc 或点外面都算答了 */
  function chosen(v: string | null): void {
    const req = ui.chooseReq
    if (!req) return
    ui.chooseReq = null
    req.resolve(v)
  }
  function onChooseKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      chosen(null)
    }
  }
</script>

<svelte:window onkeydown={ui.confirmReq ? onKey : ui.chooseReq ? onChooseKey : undefined} />

{#if ui.confirmReq}
  <div class="backdrop" role="presentation" onclick={() => done(false)}></div>
  {#if ui.confirmReq.review}
    <McpReviewDialog review={ui.confirmReq.review} onresolve={done} />
  {:else}
    <div class="dlg card" role="alertdialog" aria-modal="true" aria-label={ui.confirmReq.title}>
      <strong>{ui.confirmReq.title}</strong>
      {#if ui.confirmReq.body}<p class="small muted">{ui.confirmReq.body}</p>{/if}
      <div class="row foot">
        <span class="grow"></span>
        <button class="btn sm" onclick={() => done(false)}>{t('common.cancel')}</button>
        <button class="btn sm danger" onclick={() => done(true)}
          >{ui.confirmReq.okLabel || t('common.ok')}</button
        >
      </div>
    </div>
  {/if}
{:else if ui.chooseReq}
  <div class="backdrop" role="presentation" onclick={() => chosen(null)}></div>
  <div
    class="dlg card choices"
    class:many={ui.chooseReq.options.length > 6}
    role="alertdialog"
    aria-modal="true"
    aria-label={ui.chooseReq.title}
  >
    <strong>{ui.chooseReq.title}</strong>
    {#if ui.chooseReq.body}<p class="small muted body">{ui.chooseReq.body}</p>{/if}
    <div class="row foot">
      <span class="grow"></span>
      {#each ui.chooseReq.options as o (o.value)}
        <button
          class="btn sm"
          class:danger={o.danger}
          class:primary={o.primary}
          onclick={() => chosen(o.value)}>{o.label}</button
        >
      {/each}
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 25%);
    z-index: 400;
  }
  .dlg {
    position: fixed;
    z-index: 401;
    left: 50%;
    top: 32%;
    transform: translate(-50%, -50%);
    width: min(420px, 90vw);
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px 18px;
    box-shadow: var(--shadow-lg);
  }
  .foot {
    margin-top: 4px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  /* 目录较多或路径较长时只滚动选项，标题和说明仍在可视范围内。 */
  .choices.many {
    top: 50%;
    max-block-size: calc(100dvh - 48px);
  }
  .choices .foot {
    min-block-size: 0;
    max-block-size: 46dvh;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .choices.many .foot {
    max-block-size: 65dvh;
  }
  .choices .foot button {
    max-inline-size: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .body {
    white-space: pre-line;
  }
</style>
