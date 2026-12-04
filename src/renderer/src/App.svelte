<script lang="ts">
  import { onMount } from 'svelte'
  import { pluginHost } from '$lib/plugins/host.svelte'
  import { wireMcp } from '$lib/mcp/bridge.svelte'
  import { platform } from '$lib/platform'
  import { ui } from '$lib/state/ui.svelte'
  import { projectState } from '$lib/state/project.svelte'
  import { i18n, t } from '$lib/i18n/index.svelte'
  import { errorMessage } from '$lib/ui/errorText'
  import { runMenuAction } from '$lib/state/menuActions'
  import zh from '$lib/i18n/zh'
  import { parseProject, readProjectText } from '$lib/core/serialize'
  import { SECTIONS, type Section } from '$lib/state/ui.svelte'
  import { chars } from '$lib/state/chars.svelte'
  import { fontLibrary } from '$lib/state/fonts.svelte'
  import Welcome from './views/Welcome.svelte'
  import Shell from './views/Shell.svelte'
  import SupportPage from './views/SupportPage.svelte'
  import Toasts from '$lib/ui/Toasts.svelte'
  import ProgressOverlay from '$lib/ui/ProgressOverlay.svelte'
  import UpdateNotice from '$lib/ui/UpdateNotice.svelte'
  // 确认框挂在最外层：开始页上也要能弹（第二个千语集的提醒、开始页里的确认）
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte'
  import PromptDialog from '$lib/ui/PromptDialog.svelte'
  import { dispatchShortcut, dispatchHistoryFunctionKey } from '$lib/state/shortcutDispatcher'
  import { SHORTCUT_ACTIONS } from '../../shared/shortcuts'
  import { installCtrlHorizontalWheel } from '$lib/ui/ctrlHorizontalWheel'
  import { installTextEditingSync } from '$lib/ui/nativeEditing'
  import { moduleWindows } from '$lib/state/moduleWindows.svelte'
  import ModuleWindowNotice from '$lib/ui/ModuleWindowNotice.svelte'
  import { backgroundStyle } from '$lib/skin/presets'

  let ready = $state(false)
  let snapshot = $state<string | null>(null)

  onMount(() => {
    moduleWindows.install(projectState)
    let mounted = true
    let stopTextEditing: (() => void) | undefined
    // 页面边界接不到的错（点按钮时的处理函数、异步任务）：也挂一条红条，不让它悄悄没了
    const shown = (e: unknown): void => {
      const msg = errorMessage(e)
      // 窗口大小变化时浏览器自己报的良性警告，不算出错
      if (/ResizeObserver loop/i.test(msg)) return
      ui.crash(t('errors.unexpectedTitle'), msg)
    }
    const onError = (e: ErrorEvent): void => shown(e.error ?? e.message)
    const onRejection = (e: PromiseRejectionEvent): void => shown(e.reason)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    const stopTheme = ui.watchSystemTheme()
    const stopChars = chars.install()
    const stopWheel = installCtrlHorizontalWheel(document)
    const workInteraction = (): void => ui.markWorkingInteraction()
    const workFocus = (event: FocusEvent): void => {
      if (event.target instanceof Element) ui.markWorkingFocus(event.target)
    }
    const workBlur = (event: FocusEvent): void => {
      if (event.target instanceof Element) ui.rememberWorkingEditor(event.target)
    }
    const workSelection = (): void => {
      if (document.activeElement) ui.rememberWorkingEditor(document.activeElement)
    }
    for (const type of ['pointerdown', 'keydown', 'input', 'change'])
      document.addEventListener(type, workInteraction, { capture: true, passive: true })
    document.addEventListener('focusin', workFocus, true)
    document.addEventListener('focusout', workBlur, true)
    document.addEventListener('selectionchange', workSelection)
    document.addEventListener('scroll', workSelection, { capture: true, passive: true })
    platform.onHistoryFunctionKey?.((key) => {
      if (!moduleWindows.blocked) dispatchHistoryFunctionKey(key)
    })
    platform.onMenu((action) => {
      if (!moduleWindows.blocked || ['zoomIn', 'zoomOut', 'zoomReset'].includes(action))
        runMenuAction(action)
    })
    const blockedKeys = (event: KeyboardEvent): void => {
      if (
        !moduleWindows.blocked ||
        event.key === 'Tab' ||
        (event.key === 'Escape' && !!(ui.chooseReq || ui.confirmReq || ui.promptReq)) ||
        (event.target instanceof Element &&
          event.target.closest('[aria-modal="true"],.module-notice'))
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', blockedKeys, true)
    void (async () => {
      await ui.loadPrefs()
      fontLibrary.onProgress()
      void fontLibrary.refresh()
      // 插件：设置读出来之后再载（要看 disabledPlugins），失败不挡启动
      void pluginHost.loadAll().catch(() => {})
      const appInfo = await platform.info()
      moduleWindows.configure(appInfo)
      if (appInfo.initialSection && SECTIONS.includes(appInfo.initialSection as Section))
        ui.nextWorkingSection = appInfo.initialSection as Section
      if (mounted && platform.kind === 'electron' && appInfo.os?.startsWith('darwin '))
        stopTextEditing = installTextEditingSync((state) => platform.setTextEditing(state))
      if (moduleWindows.isClient) {
        await moduleWindows.attach()
        ready = true
        return
      }
      // 子窗口不独立读盘，也不启动第二份 MCP 或崩溃恢复写入。
      wireMcp()
      if (ui.prefs.mcpEnabled && ui.prefs.mcpToken)
        void platform.mcpStart(ui.prefs.mcpPort ?? 7421, ui.prefs.mcpToken)
      snapshot = await platform.loadSnapshot()
      if (appInfo.secondInstance)
        void ui.choose(t('secondInstance.title'), t('secondInstance.body'), [
          { value: 'ok', label: t('common.ok'), primary: true }
        ])
      if (!snapshot && ui.prefs.reopenLast) {
        const recent = await platform.getRecent()
        if (recent[0]) {
          const r = await platform.openRecent(recent[0]).catch(() => null)
          if (r) {
            try {
              projectState.load(parseProject(await readProjectText(r.content)), r.target)
              const initial = appInfo.initialSection
              if (initial && SECTIONS.includes(initial as Section)) ui.section = initial as Section
            } catch {
              /* 留在欢迎页 */
            }
          }
        }
      }
      ready = true
    })()

    platform.onSaveAndClose(async () => {
      await ui.flushWorkingState()
      if (await projectState.save()) platform.closeNow()
      else await platform.moduleRequest({ operation: 'control', command: 'cancel-close' })
    })

    return () => {
      mounted = false
      window.removeEventListener('keydown', blockedKeys, true)
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
      stopTheme()
      stopChars()
      stopWheel()
      for (const type of ['pointerdown', 'keydown', 'input', 'change'])
        document.removeEventListener(type, workInteraction, true)
      document.removeEventListener('focusin', workFocus, true)
      document.removeEventListener('focusout', workBlur, true)
      document.removeEventListener('selectionchange', workSelection)
      document.removeEventListener('scroll', workSelection, true)
      if (!moduleWindows.closing) void ui.flushWorkingState()
      stopTextEditing?.()
    }
  })

  /** 这套皮肤有没有花纹（星月夜的星点）：没有就不画那一层 */
  const hasPattern = $derived(
    !!ui.prefs.skin?.[ui.resolvedTheme]?.['--skin-pattern'] ||
      !!ui.prefs.skin?.light?.['--skin-pattern'] ||
      !!ui.prefs.skin?.dark?.['--skin-pattern']
  )

  // 原生菜单、右键菜单、关窗对话框：按当前界面语言把文字发给主进程（换语言就重发）
  const NATIVE_KEYS = Object.keys(zh.native)
  $effect(() => {
    const locale = i18n.locale
    platform.setNativeText(
      locale,
      Object.fromEntries([
        ...NATIVE_KEYS.map((k) => [k, t(`native.${k}`)]),
        ...SHORTCUT_ACTIONS.map((action) => ['shortcut:' + action.id, t(action.label)])
      ])
    )
  })

  $effect(() => {
    void projectState.dirty
    void projectState.saving
    void projectState.canUndo
    void projectState.canRedo
    void projectState.lastSavedAt
    void projectState.target
    void projectState.example
    moduleWindows.publishStatus()
  })

  // 标题栏
  $effect(() => {
    const name = projectState.project?.meta.name || ''
    document.title = (projectState.dirty ? '● ' : '') + (name ? `${name} — ` : '') + t('app.name')
  })

  // 自动保存
  $effect(() => {
    const secs = ui.prefs.autosaveSeconds
    if (moduleWindows.isClient || !secs || secs <= 0) return
    const id = setInterval(() => {
      if (projectState.dirty && projectState.target && !projectState.saving)
        void projectState.save(false, { auto: true })
    }, secs * 1000)
    return () => clearInterval(id)
  })

  // 崩溃恢复快照：脏了 5 秒后写一份
  $effect(() => {
    if (moduleWindows.isClient || !projectState.dirty) return
    const id = setTimeout(() => void projectState.snapshot(), 5000)
    return () => clearTimeout(id)
  })
</script>

<svelte:window onkeydown={dispatchShortcut} />

{#if !ready}
  <div class="boot muted">{t('common.loading')}</div>
{:else if projectState.project}
  <div class="workspace" hidden={ui.supportOpen} inert={ui.supportOpen || moduleWindows.blocked}>
    <Shell />
  </div>
{:else if moduleWindows.isClient}
  <div class="boot muted">
    {t(moduleWindows.connected ? 'common.loading' : 'moduleWindows.disconnected')}
  </div>
{:else}
  <div class="workspace" hidden={ui.supportOpen} inert={ui.supportOpen || moduleWindows.blocked}>
    <svelte:boundary
      onerror={(e, reset) => {
        console.error(e)
        ui.crash(t('errors.crashTitle', { page: t('nav.welcome') }), errorMessage(e))
        setTimeout(reset, 0)
      }}
    >
      <Welcome
        {snapshot}
        onsnapshothandled={() => {
          snapshot = null
        }}
      />
    </svelte:boundary>
  </div>
{/if}
{#if ready && ui.supportOpen}<SupportPage onback={() => (ui.supportOpen = false)} />{/if}
<!-- 皮肤盖在窗口上的两层：预设的花纹（星月夜的星点）和自定义背景图，都不接鼠标。
     没花纹时这一层不画，省一层盖住整个窗口的合成层 -->
{#if hasPattern}
  <div class="skin-pattern" aria-hidden="true"></div>
{/if}
{#if ui.prefs.skin?.background?.image}
  <div class="skin-bg" aria-hidden="true" style={backgroundStyle(ui.prefs.skin.background)}></div>
{/if}
<ModuleWindowNotice />
<Toasts />
<ConfirmDialog />
<PromptDialog />
<ProgressOverlay />
{#if !moduleWindows.isClient}<UpdateNotice />{/if}

<style>
  .workspace {
    height: 100%;
  }
  .workspace[hidden] {
    display: none;
  }
  .boot {
    height: 100%;
    display: grid;
    place-items: center;
  }
</style>
