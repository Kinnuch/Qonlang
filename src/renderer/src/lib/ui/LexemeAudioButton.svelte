<script module lang="ts">
  import { ui } from '$lib/state/ui.svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { isLexemeRecording, type LexemeRecording } from '$lib/core/lexemeAudio'

  // 同一窗口只播放一条；词库列表、词条卡和录入面板共用播放状态。
  let current = $state.raw<{
    recording: LexemeRecording
    player: HTMLAudioElement
    origin: symbol
  } | null>(null)

  function stop(): void {
    const previous = current?.player
    if (!previous) return
    current = null
    previous.onended = null
    previous.onerror = null
    previous.pause()
    previous.removeAttribute('src')
    previous.load()
  }

  function play(recording: LexemeRecording, origin: symbol): void {
    const same = current?.recording === recording
    stop()
    if (same) return
    if (!isLexemeRecording(recording)) {
      ui.toast(t('voiceSupport.failed'))
      return
    }
    const player = new Audio()
    current = { recording, player, origin }
    const failed = (): void => {
      if (current?.player !== player) return
      stop()
      ui.toast(t('voiceSupport.failed'))
    }
    player.onerror = failed
    player.onended = () => {
      if (current?.player === player) stop()
    }
    player.src = recording.dataUrl
    void player.play().catch(failed)
  }
</script>

<script lang="ts">
  import { Volume2, VolumeX, Square } from '@lucide/svelte'
  import { projectState } from '$lib/state/project.svelte'
  import type { Lexeme } from '$lib/core/model'
  let { lexeme }: { lexeme: Lexeme } = $props()
  const origin = Symbol()
  const playing = $derived(!!current && current.recording === lexeme.recording)
  const hint = $derived(
    playing
      ? t('voiceSupport.stop')
      : lexeme.recording
        ? t('voiceSupport.play', { word: lexeme.lemma })
        : t(projectState.readOnly ? 'voiceSupport.unavailable' : 'voiceSupport.missing')
  )
  $effect(() => {
    // 切换选中项、撤销、更换录音或离开页面时，结束由这个按钮发起的播放。
    void lexeme.recording
    return () => {
      if (current?.origin === origin) stop()
    }
  })
</script>

<button
  type="button"
  class="sound"
  class:missing={!lexeme.recording}
  class:playing
  data-lexeme-play={lexeme.id}
  title={hint}
  aria-label={hint}
  aria-pressed={playing}
  onclick={(e) => {
    e.stopPropagation()
    if (lexeme.recording) play(lexeme.recording, origin)
    else ui.toast(hint)
  }}
  ondblclick={(e) => e.stopPropagation()}
>
  {#if playing}<Square size={12} fill="currentColor" />{:else if lexeme.recording}<Volume2
      size={15}
    />{:else}<VolumeX size={15} />{/if}
</button>

<style>
  .sound {
    display: inline-grid;
    place-items: center;
    vertical-align: middle;
    inline-size: 24px;
    block-size: 24px;
    flex: none;
    background: transparent;
    padding: 0;
    color: var(--accent-text);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .sound.missing {
    color: var(--text-3);
  }
  .sound:hover,
  .sound:focus-visible,
  .sound.playing {
    color: var(--accent-text);
    background: var(--accent-soft);
    border-color: var(--border);
  }
</style>
