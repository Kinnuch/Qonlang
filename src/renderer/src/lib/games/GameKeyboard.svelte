<script lang="ts">
  import { onMount } from 'svelte'
  import { Keyboard } from '@lucide/svelte'
  import { t } from '$lib/i18n/index.svelte'
  import { gameShortcut } from './gameTyping'
  let {
    type,
    erase,
    submit
  }: { type: (text: string) => void; erase: () => void; submit: () => void } = $props()
  let input: HTMLInputElement
  let composing = false
  function key(event: KeyboardEvent): void {
    if (composing || gameShortcut(event)) return
    if (event.key === 'Backspace') erase()
    else if (event.key === 'Enter') {
      if (!event.repeat) submit()
    } else if ([...event.key].length === 1) type(event.key)
    else return
    event.preventDefault()
  }
  function commit(): void {
    if (composing || !input.value) return
    type(input.value)
    input.value = ''
  }
  onMount(() => {
    const panel = input.closest('[role="dialog"]')
    const focus = (): void => input.focus({ preventScroll: true })
    // 鼠标点选后可直接继续打字，Tab 导航到的按钮仍允许用键盘正常操作。
    const pointer = (e: Event): void => {
      if (
        e instanceof MouseEvent &&
        e.detail &&
        e.target instanceof Element &&
        !e.target.closest('input,textarea,select,[contenteditable]')
      )
        focus()
    }
    focus()
    panel?.addEventListener('click', pointer)
    return () => panel?.removeEventListener('click', pointer)
  })
</script>

<label class="typing small muted">
  <Keyboard size={14} />
  <input
    bind:this={input}
    type="text"
    class="small"
    data-game-keyboard
    aria-label={t('games.keyboard')}
    placeholder={t('games.keyboard')}
    autocomplete="off"
    autocapitalize="off"
    spellcheck={false}
    onkeydown={key}
    oncompositionstart={() => (composing = true)}
    oncompositionend={() => {
      composing = false
      commit()
    }}
    oninput={(e) => {
      if (!(e instanceof InputEvent) || !e.isComposing) commit()
    }}
  />
</label>

<style>
  .typing {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    cursor: text;
    min-inline-size: 0;
  }
  .typing:focus-within {
    color: var(--accent-text);
  }
  .typing input {
    border: 0;
    background: transparent;
    padding: 2px 0;
    color: var(--text);
    font: inherit;
    field-sizing: content;
    max-inline-size: calc(100% - 24px);
    min-inline-size: 1em;
    outline-offset: 3px;
  }
  .typing input:focus {
    outline: none;
  }
  .typing input::placeholder {
    color: var(--text-2);
  }
  .typing :global(svg) {
    flex: none;
  }
</style>
