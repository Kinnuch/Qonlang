<script lang="ts">
  /**
   * 「应用」这一档设置（界面、保存与启动、更新、显示）：跟项目无关，所以设置页和开始页都用它。
   */
  import { ui } from '$lib/state/ui.svelte'
  import { t, localeOptions } from '$lib/i18n/index.svelte'
  import { Eye, Palette, RefreshCw, Save } from '@lucide/svelte'
  import HelpDot from '$lib/ui/HelpDot.svelte'
  import AccountPanel from '$lib/ui/AccountPanel.svelte'
  // 暂时隐藏账号入口，保留完整登录面板以便后续启用。
  const showAccountSettings = false
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  import { platform } from '$lib/platform'
  import SettingItem from '$lib/ui/SettingItem.svelte'
  import { cardBlockVisible, setCardBlockVisible } from '$lib/ui/cardBlocks'
  async function chooseDirectory(): Promise<void> {
    const folder = await platform.chooseProjectDirectory?.()
    if (folder) {
      ui.prefs.defaultProjectDirectory = folder
      await ui.savePrefs()
    }
  }
  async function clearDirectory(): Promise<void> {
    ui.prefs.defaultProjectDirectory = ''
    await ui.savePrefs()
  }
</script>

<div class="groups" data-tour="settings-app">
  {#if showAccountSettings}<AccountPanel />{/if}
  <section class="card group">
    <h3><Palette size={15} />{t('settings.groups.ui')}</h3>
    <div class="grid">
      <SettingItem
        id="locale"
        label={t('settings.uiLanguage')}
        value={ui.prefs.locale}
        format={(v) => localeOptions().find((x) => x.code === v)?.label ?? String(v)}
      >
        <div class="field">
          <label for="s-locale">{t('settings.uiLanguage')}</label>
          <select
            id="s-locale"
            class="select"
            bind:value={ui.prefs.locale}
            onchange={() => ui.savePrefs()}
          >
            {#each localeOptions() as l (l.code)}<option value={l.code}>{l.label}</option>{/each}
          </select>
        </div>
      </SettingItem>
      <SettingItem
        id="theme"
        label={t('settings.theme')}
        value={ui.prefs.theme}
        format={(v) =>
          t(
            v === 'system'
              ? 'settings.themeSystem'
              : v === 'dark'
                ? 'settings.themeDark'
                : 'settings.themeLight'
          )}
      >
        <div class="field">
          <label for="s-theme">{t('settings.theme')}</label>
          <select
            id="s-theme"
            class="select"
            bind:value={ui.prefs.theme}
            onchange={() => ui.savePrefs()}
          >
            <option value="system">{t('settings.themeSystem')}</option>
            <option value="light">{t('settings.themeLight')}</option>
            <option value="dark">{t('settings.themeDark')}</option>
          </select>
        </div>
        {#snippet preview(v)}<span
            class="theme-demo"
            class:night={v === 'dark' || (v === 'system' && systemDark)}>Aa <span></span></span
          ><span
            >{t(
              v === 'system'
                ? 'settings.themeSystem'
                : v === 'dark'
                  ? 'settings.themeDark'
                  : 'settings.themeLight'
            )}</span
          >{/snippet}</SettingItem
      >
      <SettingItem
        id="doc-format"
        label={t('docs.defaultFormat')}
        value={ui.prefs.defaultDocFormat === 'latex'
          ? 'LaTeX'
          : ui.prefs.defaultDocFormat === 'html'
            ? 'HTML'
            : 'Markdown'}
      >
        <div class="field">
          <label for="s-doc-format"
            >{t('docs.defaultFormat')}<HelpDot tip={t('docs.defaultFormatHint')} /></label
          >
          <select
            id="s-doc-format"
            class="select"
            data-default-document-format
            value={ui.prefs.defaultDocFormat ?? 'markdown'}
            onchange={(e) => {
              ui.prefs.defaultDocFormat =
                e.currentTarget.value === 'latex'
                  ? 'latex'
                  : e.currentTarget.value === 'html'
                    ? 'html'
                    : 'markdown'
              void ui.savePrefs()
            }}
          >
            <option value="markdown">Markdown</option><option value="html">HTML</option><option
              value="latex">LaTeX</option
            >
          </select>
        </div>
      </SettingItem>
      <SettingItem
        id="selection-lookup"
        label={t('settings.documentSelectionLookup')}
        value={ui.prefs.documentSelectionLookup !== false}
      >
        <label class="row check wide">
          <input
            type="checkbox"
            data-document-selection-toggle
            checked={ui.prefs.documentSelectionLookup !== false}
            onchange={(e) => ui.setDocumentSelectionLookup(e.currentTarget.checked)}
          />
          {t('settings.documentSelectionLookup')}
        </label>
      </SettingItem>
      <SettingItem
        id="gallery-long"
        label={t('settings.galleryLong')}
        value={ui.prefs.galleryLong ?? 'skip'}
        format={(v) =>
          t(
            v === 'cut'
              ? 'settings.galleryLongCut'
              : v === 'wrap'
                ? 'settings.galleryLongWrap'
                : 'settings.galleryLongSkip'
          )}
      >
        <div class="field">
          <label for="s-gallery-long"
            >{t('settings.galleryLong')}<HelpDot tip={t('settings.galleryLongHint')} /></label
          >
          <select
            id="s-gallery-long"
            class="select"
            value={ui.prefs.galleryLong ?? 'skip'}
            onchange={(e) => {
              ui.prefs.galleryLong = (e.currentTarget as HTMLSelectElement).value as
                'skip' | 'cut' | 'wrap'
              void ui.savePrefs()
            }}
          >
            <option value="skip">{t('settings.galleryLongSkip')}</option>
            <option value="cut">{t('settings.galleryLongCut')}</option>
            <option value="wrap">{t('settings.galleryLongWrap')}</option>
          </select>
        </div>
      </SettingItem>
      <SettingItem
        id="help-dots"
        label={t('settings.showHelpDots')}
        value={ui.prefs.showHelpDots !== false}
      >
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.showHelpDots}
            onchange={() => ui.savePrefs()}
          />
          {t('settings.showHelpDots')}
        </label>
      </SettingItem>
      <SettingItem
        id="guide-tour"
        label={t('settings.guideTourAlways')}
        value={!!ui.prefs.guideTourAlways}
        tour="settings-guide"
      >
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.guideTourAlways}
            onchange={() => ui.savePrefs()}
          />
          {t('settings.guideTourAlways')}
        </label>
      </SettingItem>
    </div>
  </section>
  <section class="card group">
    <h3><Save size={15} />{t('settings.groups.saving')}</h3>
    <div class="grid">
      <SettingItem id="autosave" label={t('settings.autosave')} value={ui.prefs.autosaveSeconds}>
        <div class="field">
          <label for="s-autosave">{t('settings.autosave')}</label>
          <input
            id="s-autosave"
            type="number"
            min="0"
            step="5"
            class="input"
            bind:value={ui.prefs.autosaveSeconds}
            onchange={() => ui.savePrefs()}
          />
        </div>
      </SettingItem>
      <SettingItem id="backups" label={t('settings.backupCount')} value={ui.prefs.backupCount}>
        <div class="field">
          <label for="s-backups">{t('settings.backupCount')}</label>
          <input
            id="s-backups"
            type="number"
            min="0"
            class="input"
            bind:value={ui.prefs.backupCount}
            onchange={() => ui.savePrefs()}
          />
        </div>
      </SettingItem>
      {#if platform.chooseProjectDirectory}
        <SettingItem
          id="project-directory"
          label={t('settingsSections.directory')}
          value={ui.prefs.defaultProjectDirectory ?? ''}
          format={(v) => String(v) || t('settingsSections.documents')}
        >
          <div class="field save-directory" data-default-project-directory>
            <label for="s-project-directory">{t('settingsSections.directory')}</label>
            <div class="row">
              <input
                id="s-project-directory"
                class="input grow"
                readonly
                value={ui.prefs.defaultProjectDirectory ?? ''}
                placeholder={t('settingsSections.documents')}
              />
              <button class="btn sm" onclick={chooseDirectory}
                >{t('settingsSections.choose')}</button
              >
              {#if ui.prefs.defaultProjectDirectory}<button
                  class="btn ghost sm"
                  onclick={clearDirectory}>{t('settingsSections.resetDirectory')}</button
                >{/if}
            </div>
          </div>
        </SettingItem>
      {/if}
      <SettingItem id="reopen-last" label={t('settings.reopenLast')} value={!!ui.prefs.reopenLast}>
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.reopenLast}
            onchange={() => ui.savePrefs()}
          />
          {t('settings.reopenLast')}
        </label>
      </SettingItem>
    </div>
  </section>
  <section class="card group">
    <h3><RefreshCw size={15} />{t('settings.groups.updates')}</h3>
    <div class="grid">
      <SettingItem
        id="check-updates"
        label={t('settings.checkUpdates')}
        value={ui.prefs.checkUpdates !== false}
      >
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.checkUpdates}
            onchange={() => {
              ui.prefs.skippedVersion = ''
              void ui.savePrefs()
            }}
          />
          {t('settings.checkUpdates')}
        </label>
      </SettingItem>
      <SettingItem
        id="update-minutes"
        label={t('settings.updateCheckMinutes')}
        value={ui.prefs.updateCheckMinutes}
      >
        <div class="field">
          <label for="s-update-minutes">{t('settings.updateCheckMinutes')}</label>
          <input
            id="s-update-minutes"
            type="number"
            min="1"
            max="1440"
            class="input"
            disabled={!ui.prefs.checkUpdates}
            bind:value={ui.prefs.updateCheckMinutes}
            onchange={() => ui.savePrefs()}
          />
        </div>
      </SettingItem>
    </div>
  </section>
  <section class="card group">
    <h3><Eye size={15} />{t('settings.groups.display')}</h3>
    <div class="grid">
      <SettingItem
        id="register-display"
        label={t('settings.registerDisplay')}
        value={ui.prefs.registerDisplay ?? 'short'}
        format={(v) =>
          t(v === 'short' ? 'settings.registerDisplayShort' : 'settings.registerDisplayFull')}
      >
        <div class="field">
          <label for="s-register">{t('settings.registerDisplay')}</label>
          <select
            id="s-register"
            class="select"
            bind:value={ui.prefs.registerDisplay}
            onchange={() => ui.savePrefs()}
          >
            <option value="short">{t('settings.registerDisplayShort')}</option>
            <option value="full">{t('settings.registerDisplayFull')}</option>
          </select>
        </div>
      </SettingItem>
      <SettingItem
        id="pron-brackets"
        label={t('settings.pronBrackets')}
        value={ui.prefs.pronBrackets ?? 'slash'}
        format={(v) =>
          t(
            v === 'slash'
              ? 'settings.pronBracketsSlash'
              : v === 'bracket'
                ? 'settings.pronBracketsBracket'
                : 'settings.pronBracketsNone'
          )}
      >
        <div class="field">
          <label for="s-pron">{t('settings.pronBrackets')}</label>
          <select
            id="s-pron"
            class="select"
            bind:value={ui.prefs.pronBrackets}
            onchange={() => ui.savePrefs()}
          >
            <option value="slash">{t('settings.pronBracketsSlash')}</option>
            <option value="bracket">{t('settings.pronBracketsBracket')}</option>
            <option value="none">{t('settings.pronBracketsNone')}</option>
          </select>
        </div>
        {#snippet preview(v)}<span class="data pronunciation"
            >{v === 'slash' ? '/…/' : v === 'bracket' ? '[…]' : '…'}</span
          >{/snippet}</SettingItem
      >
      <SettingItem
        id="examples"
        label={t('settings.examplesPerEntry')}
        value={ui.prefs.examplesPerEntry ?? 3}
      >
        <div class="field">
          <label for="s-examples">{t('settings.examplesPerEntry')}</label>
          <input
            id="s-examples"
            type="number"
            min="0"
            max="20"
            class="input"
            bind:value={ui.prefs.examplesPerEntry}
            onchange={() => ui.savePrefs()}
          />
        </div>
        {#snippet preview(v)}<span>{v}</span><span class="example-lines"
            >{#each Array(Math.max(0, Math.min(20, Math.trunc(Number(v) || 0)))) as _, i (i)}<i
              ></i>{/each}</span
          >{/snippet}</SettingItem
      >
      <SettingItem
        id="duplicates"
        label={t('settings.highlightDuplicates')}
        value={!!ui.prefs.highlightDuplicates}
      >
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.highlightDuplicates}
            onchange={() => ui.savePrefs()}
          />
          {t('settings.highlightDuplicates')}
        </label>
      </SettingItem>
      <SettingItem
        id="derived-mark"
        label={t('settings.showDerivedMark')}
        value={!!ui.prefs.showDerivedMark}
      >
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.showDerivedMark}
            onchange={() => ui.savePrefs()}
          />
          {t('settings.showDerivedMark')}
        </label>
      </SettingItem>
      <SettingItem
        id="history"
        label={t('settings.showHistory')}
        value={cardBlockVisible(ui.prefs.cardHidden, 'history', ui.prefs.showHistory)}
      >
        <label class="row check">
          <input
            type="checkbox"
            checked={cardBlockVisible(ui.prefs.cardHidden, 'history', ui.prefs.showHistory)}
            onchange={(e) => {
              ui.prefs.showHistory = e.currentTarget.checked
              ui.prefs.cardHidden = setCardBlockVisible(
                ui.prefs.cardHidden,
                'history',
                e.currentTarget.checked
              )
              void ui.savePrefs()
            }}
          />
          {t('settings.showHistory')}<HelpDot tip={t('settings.showHistoryHint')} />
        </label>
      </SettingItem>
      <SettingItem
        id="examples-script"
        label={t('settings.examplesShowScript')}
        value={!!ui.prefs.examplesShowScript}
      >
        <label class="row check">
          <input
            type="checkbox"
            bind:checked={ui.prefs.examplesShowScript}
            onchange={() => ui.savePrefs()}
          />
          {t('settings.examplesShowScript')}
        </label>
      </SettingItem>
    </div>
  </section>
</div>

<style>
  .theme-demo {
    display: flex;
    inline-size: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 10px;
    background: #fafafa;
    color: #223238;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    font-size: 17px;
  }
  .theme-demo.night {
    background: #202528;
    color: #f4f7fa;
  }
  .theme-demo span {
    background: var(--accent);
    inline-size: 26px;
    block-size: 9px;
    border-radius: 12px;
  }
  .pronunciation {
    font-size: 22px;
  }
  .example-lines {
    display: grid;
    gap: 4px;
    inline-size: 100%;
  }
  .example-lines i {
    block-size: 4px;
    border-radius: 2px;
    background: var(--text-3);
    opacity: 0.65;
    inline-size: 92%;
  }
  .example-lines i:nth-child(even) {
    inline-size: 72%;
  }

  .save-directory {
    grid-column: 1 / -1;
  }
  .save-directory input {
    min-width: 0;
  }
  .groups {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .group {
    padding: 14px 18px 4px;
  }
  .group h3 {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 14px;
    margin-bottom: 10px;
  }
  /* 窄的时候（开始页右边那个面板）一行一个，宽了才两列 */
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    column-gap: 20px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 12px;
  }
  .field label {
    font-size: 12px;
    color: var(--text-2);
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .check {
    gap: 8px;
    margin-bottom: 12px;
  }
</style>
