// 在独立 Electron 进程中通过鼠标、键盘、原生菜单 IPC 检查打包后的界面。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { compileNativeMacKeys } from './macos-native-keys.mjs'
import { selectShortcut, smokeMacShortcuts } from './smoke-macos-shortcuts.mjs'

const require = createRequire(import.meta.url)
const self = fileURLToPath(import.meta.url)
const repo = path.resolve(path.dirname(self), '..')
const prefix = 'qonlang-interaction-'

function runIsolated() {
  const temporary = fs.realpathSync(os.tmpdir())
  const dir = fs.mkdtempSync(path.join(temporary, prefix))
  try {
    const nativeAddon = compileNativeMacKeys(dir)
    fs.copyFileSync(
      path.join(repo, 'examples/Aelith.laim.json'),
      path.join(dir, 'sample.laim.json')
    )
    fs.writeFileSync(
      path.join(dir, 'prefs.json'),
      JSON.stringify({
        locale: 'en',
        reopenLast: false,
        checkUpdates: false,
        mcpEnabled: false,
        autosaveSeconds: 0,
        seenTours: ['welcome', 'languages', 'script', 'lexicon', 'corpus', 'phrasebook', 'docs']
      })
    )
    fs.writeFileSync(
      path.join(dir, 'recent.json'),
      JSON.stringify([
        {
          path: path.join(dir, 'sample.laim.json'),
          name: 'Aelith',
          handleKey: null,
          openedAt: new Date().toISOString()
        }
      ])
    )
    const env = {
      ...process.env,
      QONLANG_SMOKE_PROFILE: dir,
      QONLANG_SMOKE_NATIVE_ADDON: nativeAddon ?? ''
    }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const run = spawnSync(
      require('electron'),
      [
        self,
        '--user-data-dir=' + dir,
        '--disable-renderer-backgrounding',
        '--host-resolver-rules=MAP * ~NOTFOUND'
      ],
      {
        cwd: repo,
        env,
        stdio: 'inherit',
        windowsHide: true,
        timeout: process.platform === 'darwin' ? 180000 : 120000
      }
    )
    if (run.error) throw run.error
    assert.equal(run.status, 0, 'Desktop interaction test failed')
  } finally {
    const target = fs.realpathSync(dir)
    assert.equal(path.dirname(target), temporary)
    assert.ok(path.basename(target).startsWith(prefix))
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 160 })
  }
}

async function runDesktop() {
  const { app, BrowserWindow, Menu, ipcMain, clipboard } = require('electron')
  const dir = fs.realpathSync(process.env.QONLANG_SMOKE_PROFILE)
  assert.equal(path.dirname(dir), fs.realpathSync(os.tmpdir()))
  assert.ok(path.basename(dir).startsWith(prefix))
  app.setPath('userData', dir)
  app.disableHardwareAcceleration()
  let win
  let loaded = false
  let popup = null
  let nativeContext = null
  let phase = 'launch'
  const errors = []
  let editing = null,
    recording = false,
    observedIgnore = null,
    writes = 0,
    inspectState = null
  const report = {
    platform: process.platform,
    arch: process.arch,
    nativeChecks: [],
    nativeEvents: [],
    nativeSelections: [],
    editingEvents: [],
    captureEvents: [],
    ignoreEvents: [],
    inputEvents: [],
    native: null,
    startup: null
  }
  const writeReport = (passed, failure) => {
    const target =
      process.env.QONLANG_SMOKE_REPORT ||
      path.join(repo, 'dist', 'desktop-smoke-' + process.platform + '.json')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(
      target,
      JSON.stringify(
        { ...report, passed, phase, errors, failure, at: new Date().toISOString() },
        null,
        2
      )
    )
  }
  // Observe real product IPC completion. No editing/capture policy is set by the test.
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    handle(channel, (...args) => {
      const result = listener(...args)
      if (['app:setTextEditing', 'app:shortcutCapture', 'project:write'].includes(channel))
        void Promise.resolve(result)
          .then((value) => {
            if (channel === 'app:setTextEditing') {
              editing = { ...args[1] }
              report.editingEvents.push({ at: Date.now(), phase, editing, ignore: observedIgnore })
              if (report.editingEvents.length > 100) report.editingEvents.shift()
            } else if (channel === 'app:shortcutCapture') {
              recording = args[1] === true
              report.captureEvents.push({
                at: Date.now(),
                phase,
                recording,
                ignore: observedIgnore
              })
              if (report.captureEvents.length > 100) report.captureEvents.shift()
            } else if (value?.ok && args[1] === path.join(dir, 'sample.laim.json')) writes++
          })
          .catch(() => {})
      return result
    })
  const timer = setTimeout(
    () => {
      console.error('Desktop test timed out during ' + phase)
      writeReport(false, 'Overall deadline')
      app.exit(1)
    },
    process.platform === 'darwin' ? 150000 : 90000
  )
  // 原生菜单仍在弹出边界观察；Mac另用自身AppKit事件验收编辑键并完整还原剪贴板。
  Menu.prototype.popup = function (options) {
    popup = { menu: this, options }
  }
  Menu.prototype.closePopup = function () {
    if (popup?.menu === this) {
      const previous = popup
      popup = null
      previous.options.callback?.()
    }
  }
  const nativeShow = BrowserWindow.prototype.show
  BrowserWindow.prototype.show = function () {
    if (process.env.GITHUB_ACTIONS === 'true') {
      this.setSize(1360, 850)
      this.center()
      nativeShow.call(this)
    } else {
      this.setBounds({ x: -16000, y: 0, width: 1360, height: 850 })
      this.showInactive()
    }
  }
  app.on('browser-window-created', (_event, window) => {
    win = window
    // Observe the real product setter, never set the routing policy from the test.
    const setIgnore = win.webContents.setIgnoreMenuShortcuts.bind(win.webContents)
    win.webContents.setIgnoreMenuShortcuts = (ignore) => {
      const result = setIgnore(ignore)
      observedIgnore = ignore
      report.ignoreEvents.push({ at: Date.now(), phase, ignore, editing, recording })
      if (report.ignoreEvents.length > 150) report.ignoreEvents.shift()
      return result
    }
    win.webContents.on('before-input-event', (_event, input) => {
      const observed = {
        at: Date.now(),
        phase,
        type: input.type,
        key: input.key,
        code: input.code,
        meta: input.meta,
        control: input.control,
        shift: input.shift,
        alt: input.alt,
        editing,
        recording,
        ignoreBefore: observedIgnore,
        ignoreAfter: null
      }
      report.inputEvents.push(observed)
      if (report.inputEvents.length > 150) report.inputEvents.shift()
      queueMicrotask(() => {
        observed.ignoreAfter = observedIgnore
      })
    })
    win.webContents.on('context-menu', (_e, p) => {
      nativeContext = {
        x: p.x,
        y: p.y,
        editable: p.isEditable,
        selected: p.selectionText?.slice(0, 40)
      }
    })
    win.webContents.once('did-finish-load', () => {
      loaded = true
    })
    win.webContents.on('render-process-gone', (_event, detail) => errors.push(detail.reason))
    win.webContents.on('did-fail-load', (_event, code, description) =>
      errors.push({ code, description })
    )
  })
  require(path.join(repo, 'out/main/index.js'))
  const wait = async (condition, description, milliseconds = 10000) => {
    const deadline = Date.now() + milliseconds
    while (Date.now() < deadline) {
      if (await condition()) return
      await delay(40)
    }
    throw Error('Timed out: ' + phase + ' / ' + description)
  }
  const bounded = async (promise, label) => {
    let timeout
    try {
      return await Promise.race([
        promise,
        new Promise((_resolve, reject) => {
          timeout = setTimeout(() => reject(Error('Unresponsive: ' + phase + ' / ' + label)), 7500)
        })
      ])
    } finally {
      clearTimeout(timeout)
    }
  }
  try {
    await wait(() => loaded && win && !win.isDestroyed(), 'main window and renderer')
    assert.equal(fs.realpathSync(app.getPath('userData')), dir)
    const transport = win.webContents.debugger
    transport.attach('1.3')
    transport.on('message', (_e, method, p) => {
      if (method === 'Runtime.exceptionThrown')
        errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text)
    })
    const send = (method, params = {}) => bounded(transport.sendCommand(method, params), method)
    await send('Runtime.enable')
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true
      })
      if (result.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      return result.result.value
    }
    const until = (expression) => wait(() => evaluate(expression), expression)
    inspectState = () =>
      evaluate(`(()=>{const a=document.activeElement,visible=e=>e.getClientRects().length>0;return {
      title:document.title,ready:document.readyState,focused:document.hasFocus(),navigation:document.querySelectorAll('.nav-btn').length,
      recent:document.querySelectorAll('[data-recent-card]').length,recentEvents:window.__smokeRecentEvents??[],
      active:a?{tag:a.tagName,id:a.id,role:a.getAttribute('role'),class:String(a.className).slice(0,100)}:null,
      overlays:[...document.querySelectorAll('dialog[open],[aria-modal="true"],.dlg,.palette,.tour-box')].filter(visible).slice(0,5).map(e=>({tag:e.tagName,class:String(e.className),text:e.textContent?.slice(0,160)})),
      crash:document.querySelector('.toast.crash')?.textContent?.slice(0,400)??''
    }})()`)
    // 用 DOM 实际命中的可见区域定位，页签受水平滚动裁剪，悬停铅笔也会改变其宽度。
    const visiblePoint = async (selector) => {
      const el = document.querySelector(selector)
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      await new Promise((done) => requestAnimationFrame(done))
      const bounds = el.getBoundingClientRect()
      let left = Math.max(0, bounds.left),
        right = Math.min(innerWidth, bounds.right)
      let top = Math.max(0, bounds.top),
        bottom = Math.min(innerHeight, bounds.bottom)
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const box = parent.getBoundingClientRect(),
          style = getComputedStyle(parent)
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left + parent.clientLeft)
          right = Math.min(right, box.left + parent.clientLeft + parent.clientWidth)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top + parent.clientTop)
          bottom = Math.min(bottom, box.top + parent.clientTop + parent.clientHeight)
        }
      }
      if (right > left && bottom > top)
        for (const fraction of [0.5, 0.25, 0.75]) {
          const x = Math.floor(left + (right - left) * fraction),
            y = Math.floor((top + bottom) / 2)
          if (el.contains(document.elementFromPoint(x, y))) return { x, y }
        }
      return { clipped: [left, top, right, bottom], bounds: bounds.toJSON() }
    }
    const click = async (selector, button = 'left') => {
      const lookup = 'document.querySelector(' + JSON.stringify(selector) + ')'
      await until('!!' + lookup)
      const locate = () =>
        evaluate('(' + visiblePoint.toString() + ')(' + JSON.stringify(selector) + ')')
      let point = await locate()
      for (let n = 0; n < 6; n++) {
        if (point.x !== undefined) {
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
          const settled = await locate()
          if (settled.x === point.x && settled.y === point.y) break
          point = settled
        } else {
          await delay(55)
          point = await locate()
        }
      }
      if (point.x === undefined)
        throw Error('Target is not visible: ' + selector + ' ' + JSON.stringify(point))
      const { x, y } = point
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', { type, button, x, y, clickCount: 1 })
    }
    const rightMenu = async (selector) => {
      popup = null
      nativeContext = null
      await evaluate(`window.__testPointer=null;document.addEventListener('contextmenu',event=>{
        const describe=el=>el?.tagName+'.'+el?.className;
        window.__testPointer={hit:describe(event.target),selection:window.getSelection()?.toString().slice(0,40),x:event.clientX,y:event.clientY};
        queueMicrotask(()=>{window.__testPointer.prevented=event.defaultPrevented})
      },{capture:true,once:true})`)
      await click(selector, 'right')
      await wait(() => popup, 'native context menu')
      const current = popup
      if (!current.menu.getMenuItemById('delete')?.enabled) {
        const pointer = await evaluate('window.__testPointer')
        const items = current.menu.items
          .filter((i) => i.type !== 'separator')
          .map((i) => [i.id || i.role || i.label, i.enabled])
        throw Error('Missing record Delete. ' + JSON.stringify({ pointer, nativeContext, items }))
      }
      return current
    }
    const nav = (name) => click('.nav-btn[title="' + name + '"]')
    const enterTag = async (selector, value) => {
      await click(selector)
      await send('Input.insertText', { text: value })
      for (const type of ['keyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', {
          type,
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13
        })
      }
      await until(
        'Array.from(document.querySelector(' +
          JSON.stringify(selector) +
          ').closest(".tags").querySelectorAll(".tagchip")).some(chip=>chip.textContent.trim()===' +
          JSON.stringify(value) +
          ')'
      )
    }
    phase = 'open a recent project'
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
      win.focus()
      await wait(() => win.isVisible() && win.isFocused(), 'first QA window activation', 15000)
      await until('document.hasFocus()')
    }
    await until(
      'document.readyState==="complete"&&!!document.querySelector("[data-recent-card] .proj:not(:disabled)")'
    )
    await evaluate(
      `(()=>{window.__smokeRecentEvents=[];for(const type of ['pointerdown','click'])document.addEventListener(type,e=>{if(e.target.closest?.('[data-recent-card] .proj'))window.__smokeRecentEvents.push({type,trusted:e.isTrusted,prevented:e.defaultPrevented})},{capture:true});return true})()`
    )
    await click('[data-recent-card] .proj')
    await delay(120)
    // macOS may use the first click only to activate. Retry solely when no DOM click
    // was delivered; a delivered click whose project fails to open remains a failure.
    if (
      process.platform === 'darwin' &&
      (await evaluate(
        `!document.querySelector('.nav-btn')&&!!document.querySelector('[data-recent-card]')&&!window.__smokeRecentEvents.some(e=>e.type==='click')`
      ))
    ) {
      app.focus({ steal: true })
      win.focus()
      await click('[data-recent-card] .proj')
    }
    await wait(
      () => evaluate('!!document.querySelector(".nav-btn[title=Corpus]")'),
      'accepted recent-project navigation',
      20000
    )
    report.startup = await inspectState()
    // 三个模块共用右侧目录。切换浏览路径时，中央编辑区不能被替换。
    for (const [section, kind] of [
      ['phrasebook', 'phrase'],
      ['docs', 'doc'],
      ['corpus', 'sentence']
    ]) {
      phase = 'browse shared folders in the inspector: ' + section
      await click('[data-module-nav="' + section + '"]')
      const directory = '#inspector-slot [data-project-directory="' + kind + '"].in-inspector'
      const central = section === 'docs' ? '.page .body' : '[data-nav-scroll="' + section + '"]'
      await until('!!document.querySelector(' + JSON.stringify(central) + ')')
      await evaluate(
        'window.__smokeCenter=document.querySelector(' + JSON.stringify(central) + ');true'
      )
      await click('[data-root-navigation="' + section + '"] [data-project-root-open]')
      await click(directory + ' [data-project-folder-open=""]')
      await click(directory + ' [data-folder-filter="' + kind + '"]')
      await until(
        '!!document.querySelector(' +
          JSON.stringify(directory + ' [data-folder-filter="' + kind + '"].active') +
          ')'
      )
      assert.ok(
        await evaluate(
          'window.__smokeCenter.isConnected && window.__smokeCenter===document.querySelector(' +
            JSON.stringify(central) +
            ') && !document.querySelector(".page .folder-grid:not(.compact) [data-directory-file]")'
        ),
        phase
      )
      await evaluate('delete window.__smokeCenter')
    }
    phase = 'new sentence, punctuation input and continued editing'
    await click('[data-tour="corpus-add"]')
    await click('#st-text')
    const projectFile = path.join(dir, 'sample.laim.json')
    const savedSentence = (text) =>
      JSON.parse(fs.readFileSync(projectFile, 'utf8')).sentences.find(
        (sentence) => sentence.text === text
      )
    let value = ''
    for (const chunk of ['(', ')', ' word (', 'text', ')']) {
      await send('Input.insertText', { text: chunk })
      value += chunk
      await until('document.querySelector("#st-text")?.value===' + JSON.stringify(value))
      // 读到 textarea.value 后还应有下一帧，避免漏过响应式更新的死循环。
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))')
      if (value === '(') {
        await click('[data-save-project]')
        await wait(() => savedSentence('(')?.tokens.length === 0, 'saved unmatched parenthesis')
        await click('#st-text')
      }
    }
    await click('[data-save-project]')
    await wait(() => savedSentence(value)?.tokens.length > 0, 'saved and analyzed sentence')
    phase = 'left and right click different lexicon entries'
    await nav('Lexicon')
    await until('document.querySelectorAll("tr[data-id] td.lemma").length>=2')
    const ids = await evaluate(
      '[...document.querySelectorAll("tr[data-id] td.lemma")].slice(0,2).map(el=>el.parentElement.dataset.id)'
    )
    const row = (id) => 'tr[data-id="' + id + '"]'
    await click(row(ids[0]) + ' td.lemma')
    await until('!!document.querySelector(' + JSON.stringify(row(ids[0]) + '.sel') + ')')
    const lexMenu = await rightMenu(row(ids[1]) + ' td.lemma')
    await until('!!document.querySelector(' + JSON.stringify(row(ids[1]) + '.sel') + ')')
    lexMenu.menu.closePopup(win)
    phase = 'remove a chosen sense, remove the last sense, and add another'
    await click('[data-add-entry]')
    await until('document.querySelectorAll("[data-sense-id]").length === 1')
    await enterTag('.tags:has([data-badge-color="new-tag"]) input[list]', 'entry-check')
    await enterTag('[data-sense-id] .tags input[list]', 'register-check')
    const senses = () =>
      evaluate('[...document.querySelectorAll("[data-sense-id]")].map(e=>e.dataset.senseId)')
    const [firstSense] = await senses()
    await click('[data-add-sense]')
    await until('document.querySelectorAll("[data-sense-id]").length === 2')
    const secondSense = (await senses())[1]
    const removeSense = (id) => click('[data-sense-id="' + id + '"] [data-sense-remove]')
    await removeSense(firstSense)
    await until('document.querySelectorAll("[data-sense-id]").length === 1')
    assert.deepEqual(await senses(), [secondSense])
    await removeSense(secondSense)
    await until('document.querySelectorAll("[data-sense-id]").length === 0')
    await click('[data-add-sense]')
    await until('document.querySelectorAll("[data-sense-id]").length === 1')
    phase = 'right click and delete a newly created script'
    await nav('Script')
    await until('!!document.querySelector("[data-tour=script-add]")')
    const readTabs = () =>
      evaluate(
        '[...document.querySelectorAll("[data-script-select]")].map(e=>e.dataset.scriptSelect)'
      )
    const original = await readTabs()
    await click('[data-tour="script-add"]')
    await wait(async () => (await readTabs()).length === original.length + 1, 'new script tab')
    const newId = (await readTabs()).find((id) => !original.includes(id))
    assert.ok(newId)
    const tab = '[data-script-select="' + newId + '"]'
    const scriptMenu = await rightMenu(tab)
    const remove = scriptMenu.menu.getMenuItemById('delete')
    remove.click(remove, win, {})
    scriptMenu.menu.closePopup(win)
    await until('!document.querySelector(' + JSON.stringify(tab) + ')')
    assert.deepEqual(await readTabs(), original, 'Deleted a different script')
    phase = 'navigate and edit after menu operations'
    await nav('Corpus')
    await click('[data-tour="corpus-add"]')
    await click('#st-text')
    await send('Input.insertText', { text: 'still editable' })
    await until('document.querySelector("#st-text")?.value==="still editable"')
    await enterTag('.inspector .tags input[list]', 'corpus-check')
    phase = 'native text-edit menu'
    popup = null
    await click('#st-text', 'right')
    await wait(() => popup, 'editable context menu')
    assert.ok(
      popup.menu.items.some((item) => item.role === 'paste'),
      'Missing native Paste in the text field'
    )
    popup.menu.closePopup(win)
    if (process.platform === 'darwin') {
      phase = 'load QA-only native AppKit keyboard helper'
      const addon = fs.realpathSync(process.env.QONLANG_SMOKE_NATIVE_ADDON)
      assert.equal(path.dirname(addon), dir)
      report.native = await smokeMacShortcuts({
        app,
        win,
        clipboard,
        native: require(addon),
        directory: dir,
        click,
        nav,
        evaluate,
        until,
        wait,
        editingState: () => editing,
        captureState: () => recording,
        ignoreState: () => observedIgnore,
        writeState: () => writes,
        setPhase: (value) => {
          phase = value
        },
        onCheck: (value) => {
          report.nativeChecks.push(value)
        },
        onNativeEvent: (value) => {
          report.nativeEvents.push(value)
          if (report.nativeEvents.length > 100) report.nativeEvents.shift()
        },
        onSelection: (value) => {
          report.nativeSelections.push(value)
        },
        onFailureState: (value) => {
          report.nativeFailure = value
        }
      })
      console.log(
        `Passed: macOS AppKit delivered ${report.native.keyCount} keys, ${report.native.checks.length} text and record checks passed.`
      )
    } else {
      report.native = { applicable: false, reason: 'macOS AppKit is tested only on macOS' }
      phase = 'shortcut selection in settings inspector'
      await nav('Settings')
      for (const action of ['undo', 'recordCopy']) {
        const row = await selectShortcut(action, click, until)
        await click(row + ' [data-shortcut-change="0"]')
        await until('!!document.querySelector("[data-shortcut-recorder]")')
        await click(row + ' [data-shortcut-cancel]')
        await until('!document.querySelector("[data-shortcut-recorder]")')
      }
    }
    assert.equal(
      await evaluate('document.querySelector(".toast.crash")?.textContent ?? ""'),
      '',
      'Page recovered from an error'
    )
    assert.deepEqual(errors, [])
    writeReport(true)
    console.log(
      'Passed: shared folder inspectors, corpus punctuation and save, tags and registers, left/right entry selection, native record menus, sense removal and re-entry, script deletion and subsequent navigation.'
    )
    app.exit(0)
  } catch (error) {
    report.failureState = await inspectState?.().catch(() => null)
    writeReport(false, String(error))
    console.error('Failed during ' + phase, error)
    console.error('Desktop state: ' + JSON.stringify(report.failureState))
    if (report.nativeFailure) {
      console.error('Native editor failure: ' + JSON.stringify(report.nativeFailure))
      console.error('Last native key: ' + JSON.stringify(report.nativeEvents.at(-1)))
      console.error('Recent editing IPC: ' + JSON.stringify(report.editingEvents.slice(-8)))
      console.error('Recent capture IPC: ' + JSON.stringify(report.captureEvents.slice(-8)))
      console.error('Recent ignore policy: ' + JSON.stringify(report.ignoreEvents.slice(-12)))
      console.error('Recent Chromium input: ' + JSON.stringify(report.inputEvents.slice(-12)))
    }
    if (process.env.GITHUB_ACTIONS === 'true') {
      const message = (phase + ': ' + error.message).split(/\r?\n/)[0].replaceAll('%', '%25')
      console.error('::error title=Desktop interaction check::' + message)
    }
    app.exit(1)
  } finally {
    clearTimeout(timer)
  }
}

if (process.versions.electron) {
  void runDesktop().catch((error) => {
    console.error(error)
    require('electron').app.exit(1)
  })
} else runIsolated()
