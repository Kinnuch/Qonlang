// 在独立 Electron 进程中通过鼠标、键盘、原生菜单 IPC 检查打包后的界面。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const self = fileURLToPath(import.meta.url)
const repo = path.resolve(path.dirname(self), '..')
const prefix = 'qonlang-interaction-'

function runIsolated() {
  const temporary = fs.realpathSync(os.tmpdir())
  const dir = fs.mkdtempSync(path.join(temporary, prefix))
  try {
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
        seenTours: ['welcome', 'languages', 'script', 'lexicon', 'corpus']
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
    const env = { ...process.env, QONLANG_SMOKE_PROFILE: dir }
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
        timeout: 120000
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
  const { app, BrowserWindow, Menu } = require('electron')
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
  const timer = setTimeout(() => {
    console.error('Desktop test timed out during ' + phase)
    app.exit(1)
  }, 90000)
  // 用发布构建的主进程创建原生 Menu，再在系统弹出边界选择命令；不操作宿主桌面或剪贴板。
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
  })
  require(path.join(repo, 'out/main/index.js'))
  const wait = async (condition, description) => {
    const deadline = Date.now() + 10000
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
    await click('[data-recent-card] .proj')
    phase = 'new sentence, punctuation input and continued editing'
    await nav('Corpus')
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
    assert.equal(
      await evaluate('document.querySelector(".toast.crash")?.textContent ?? ""'),
      '',
      'Page recovered from an error'
    )
    assert.deepEqual(errors, [])
    console.log(
      'Passed: corpus punctuation and save, tags and registers, left/right entry selection, native record menus, sense removal and re-entry, script deletion and subsequent navigation.'
    )
    app.exit(0)
  } catch (error) {
    console.error('Failed during ' + phase, error)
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
