import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/** All tested commands are NSEvents sent through the QA process's own NSApplication.
 * DOM helpers below inspect state or prepare a readonly text selection, never execute edits. */
export async function smokeMacShortcuts({
  app,
  win,
  clipboard,
  native,
  directory,
  click,
  nav,
  evaluate,
  until,
  wait,
  editingState,
  captureState,
  ignoreState,
  writeState,
  setPhase: publishPhase,
  onCheck,
  onNativeEvent,
  onSelection,
  onFailureState
}) {
  const historyDelivery = []
  const checks = [],
    windows = new Set()
  let keyCount = 0,
    eventCount = 0,
    clipboardRestored = false,
    activeEditor = null,
    phase = 'Cocoa native keyboard'
  const setPhase = (value) => {
    phase = value
    publishPhase(value)
  }
  // Only the isolated public fixture and QA probe editor are inspected here.
  const editorState = async () => ({
    at: new Date().toISOString(),
    main: { editing: editingState(), recording: captureState(), ignore: ignoreState() },
    renderer: await evaluate(`(()=>{
      const e=${activeEditor ? `document.querySelector(${JSON.stringify(activeEditor)})` : 'null'},a=document.activeElement,s=window.getSelection();
      const input=e instanceof HTMLInputElement||e instanceof HTMLTextAreaElement;
      const value=e?(input?e.value:e.textContent):null;
      let start=input?e.selectionStart:null,end=input?e.selectionEnd:null;
      const inside=!!e&&!!s?.rangeCount&&e.contains(s.anchorNode)&&e.contains(s.focusNode);
      if(!input&&inside){const r=s.getRangeAt(0),before=document.createRange();before.selectNodeContents(e);before.setEnd(r.startContainer,r.startOffset);start=before.toString().length;end=start+r.toString().length}
      return {focused:document.hasFocus(),active:a?{tag:a.tagName,id:a.id,editable:a.isContentEditable}:null,
        editor:e?{selector:${JSON.stringify(activeEditor)},value:value?.slice(0,2000),length:value?.length,selectionStart:start,selectionEnd:end,
          selectionDirection:input?e.selectionDirection:null,selected:(input?e.value.slice(start,end):inside?s.toString():'').slice(0,2000),selectionInside:input?document.activeElement===e:inside}:null}
    })()`)
  })
  const check = (name, condition) => {
    assert.ok(condition, name)
    const result = { name, passed: true }
    checks.push(result)
    onCheck?.(result)
  }
  const key = async (name, modifiers = {}) => {
    const mask =
      (modifiers.command === false ? 0 : 1) |
      (modifiers.shift ? 2 : 0) |
      (modifiers.alt ? 4 : 0) |
      (modifiers.control ? 8 : 0)
    const chord = [
      mask & 1 && 'Cmd',
      mask & 2 && 'Shift',
      mask & 4 && 'Alt',
      mask & 8 && 'Ctrl',
      name.toUpperCase()
    ]
      .filter(Boolean)
      .join('+')
    publishPhase(phase + ' / ' + chord)
    const event = {
      index: keyCount + 1,
      key: name,
      mask,
      chord,
      phase,
      before: await editorState(),
      after: null
    }
    onNativeEvent?.(event)
    const evidence = native.sendKey(name, mask)
    Object.assign(event, evidence)
    assert.ok(
      evidence.keyWindow && evidence.applicationMenu,
      'AppKit key/window/menu routing unavailable'
    )
    windows.add(evidence.windowNumber)
    keyCount++
    eventCount += evidence.eventCount
    // Yield to Chromium without guessing when a text command completed. Every edit
    // below waits for its actual value or selection before sending the next command.
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))')
    event.after = await editorState()
    return event
  }
  const type = async (text, selector, prefix = '') => {
    for (const letter of text) {
      await key(letter === ' ' ? 'space' : letter, { command: false })
      prefix += letter
      await expectValue(selector, prefix)
    }
  }
  const expectValue = (selector, text) =>
    until(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});return (e instanceof HTMLInputElement||e instanceof HTMLTextAreaElement?e.value:e.textContent)===${JSON.stringify(text)}})()`
    )
  const selectAll = async (selector, stage) => {
    setPhase(stage + ': select all before replacement')
    const value = await evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});return e instanceof HTMLInputElement||e instanceof HTMLTextAreaElement?e.value:e.textContent})()`
    )
    const event = await key('a')
    await wait(async () => {
      const state = (await editorState()).renderer.editor
      return (
        state?.selectionInside &&
        state.selectionStart === 0 &&
        state.selectionEnd === value.length &&
        state.selected === value
      )
    }, 'native Cmd+A selected the complete editor value')
    event.completed = await editorState()
    onSelection?.({ phase, keyIndex: event.index, before: event.before, selected: event.completed })
  }
  const context = (editable, selectedText) =>
    wait(() => {
      const state = editingState()
      return (
        state?.editable === editable &&
        (selectedText === undefined || state.selectedText === selectedText)
      )
    }, `actual renderer editing context ${editable}/${selectedText}`)
  const projectFile = path.join(directory, 'sample.laim.json')
  const prefsFile = path.join(directory, 'prefs.json')
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return null
    }
  }
  const countEntries = () => read(projectFile)?.lexemes.length
  const save = async (expected) => {
    const generation = writeState()
    await click('[data-save-project]')
    await wait(() => writeState() > generation, 'actual project write completed')
    if (expected !== undefined) assert.equal(countEntries(), expected, 'exact saved entry count')
  }
  const installPanel = () =>
    evaluate(`(()=>{
    document.querySelector('#native-key-probes')?.remove();
    const panel=document.createElement('section');panel.id='native-key-probes';
    panel.style.cssText='position:fixed;left:240px;top:100px;width:440px;padding:12px;background:white;color:black;border:2px solid black;z-index:10000;font:16px sans-serif';
    panel.innerHTML='<input id="native-input" aria-label="Native input" value="start" style="width:100%">'+
      '<div id="native-ce" contenteditable="true" style="padding:6px;border:1px solid">start</div>'+
      '<div id="native-ce-empty" contenteditable style="padding:6px;border:1px solid">start</div>'+
      '<div id="native-ce-plain" contenteditable="plaintext-only" style="padding:6px;border:1px solid">start</div>'+
      '<div id="native-inherit" contenteditable="true" style="padding:6px;border:1px solid"><span id="native-inherit-child" tabindex="0">start</span></div>'+
      '<div contenteditable="true"><span id="native-false" tabindex="0" contenteditable="false">readonly island</span></div>'+
      '<p id="native-readonly" tabindex="0">readonly selection</p>';
    document.body.appendChild(panel);return true
  })()`)
  const removePanel = () =>
    evaluate(
      `(()=>{window.getSelection()?.removeAllRanges();document.querySelector('#native-key-probes')?.remove();return true})()`
    )
  const editCase = async (label, target, host = target) => {
    const stage = 'Cocoa text editing: ' + label
    activeEditor = host
    setPhase(stage + ': focus')
    await click(target)
    await context(true)
    await selectAll(host, stage + ': initial text')
    setPhase(stage + ': type alpha')
    await type('alpha', host)
    await selectAll(host, stage + ': copy source')
    clipboard.writeText('native-copy-sentinel')
    setPhase(stage + ': Cmd+C copies alpha')
    await key('c')
    await wait(() => clipboard.readText() === 'alpha', 'native system copy')
    setPhase(stage + ': Cmd+X removes alpha')
    await key('x')
    await expectValue(host, '')
    check(
      label + ': Cmd+A/C/X use selection and the system clipboard',
      clipboard.readText() === 'alpha'
    )
    setPhase(stage + ': Cmd+Z restores cut alpha')
    await key('z')
    await expectValue(host, 'alpha')
    setPhase(stage + ': Cmd+Shift+Z redoes cut')
    await key('z', { shift: true })
    await expectValue(host, '')
    setPhase(stage + ': type beta after redo')
    await type('beta', host)
    check(label + ': native undo/Shift-redo still accepts typing', true)
    await selectAll(host, stage + ': paste over beta')
    setPhase(stage + ': Cmd+V replaces beta with alpha')
    await key('v')
    await expectValue(host, 'alpha')
    setPhase(stage + ': Cmd+Z restores pasted-over beta')
    await key('z')
    await expectValue(host, 'beta')
    setPhase(stage + ': Cmd+Y redoes paste of alpha')
    await key('y')
    await expectValue(host, 'alpha')
    setPhase(stage + ': type q after Cmd+Y')
    await type('q', host, 'alpha')
    check(label + ': Cmd+V/Z/Y redo still accepts typing', true)
  }
  const readonlyCopy = async (selector, text) => {
    activeEditor = selector
    await click(selector)
    await evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=document.createRange();r.selectNodeContents(e);const s=window.getSelection();s.removeAllRanges();s.addRange(r);return true})()`
    )
    await context(false, true)
    clipboard.writeText('native-readonly-sentinel')
    await key('c')
    await wait(() => clipboard.readText() === text, 'native readonly selection copy')
    check(selector + ': ordinary selected text copies without record actions', true)
    await evaluate('window.getSelection()?.removeAllRanges()')
  }
  const settings = async () => {
    activeEditor = null
    await removePanel()
    await nav('Settings')
    await until('!!document.querySelector("[data-shortcut-settings]")')
  }
  const shortcut = async (action, operation, name, modifiers = {}) => {
    const row = `[data-shortcut-action="${action}"]`
    setPhase(`Cocoa shortcut ${operation}: ${action}`)
    if (operation === 'change') {
      await click(row + ' [data-shortcut-change="0"]')
      await until('!!document.querySelector("[data-shortcut-recorder]")')
      await wait(() => captureState() === true, 'real shortcut recording enabled')
      await key(name, modifiers)
      await until(
        '!!document.querySelector("[data-shortcut-recorder]")?.value&&document.querySelector("[data-shortcut-apply]")?.disabled===false'
      )
      await click('[data-shortcut-apply]')
    } else await click(row + ` [data-shortcut-${operation}]`)
    await wait(() => captureState() === false, 'real shortcut recording disabled')
    await until('!document.querySelector("[data-shortcut-recorder]")')
  }
  native.saveClipboard()
  try {
    app.focus({ steal: true })
    win.focus()
    await wait(() => win.isFocused(), 'native QA window focus')
    await editCase('corpus textarea', '#st-text')
    await installPanel()
    for (const [label, target, host] of [
      ['input', '#native-input'],
      ['contenteditable=true', '#native-ce'],
      ['contenteditable empty', '#native-ce-empty'],
      ['plaintext-only', '#native-ce-plain'],
      ['inherited contenteditable', '#native-inherit-child', '#native-inherit']
    ])
      await editCase(label, target, host)
    setPhase('Cocoa readonly/false-island copy')
    await readonlyCopy('#native-false', 'readonly island')
    await readonlyCopy('#native-readonly', 'readonly selection')
    await removePanel()
    await nav('Lexicon')
    await until('document.querySelectorAll("tr[data-id] td.lemma").length>0')
    await click('tr[data-id] td.lemma')
    await context(false, false)
    await save()
    const before = countEntries()
    clipboard.writeText('native-record-sentinel')
    await key('c')
    await wait(
      () => clipboard.readText() !== 'native-record-sentinel',
      'native record copy payload'
    )
    await key('v')
    await save(before + 1)
    check('record Cmd+C/V adds exactly one entry', countEntries() === before + 1)
    const copied = clipboard.readText()
    await key('x')
    await wait(() => clipboard.readText() !== copied, 'native record cut payload')
    await save(before + 1)
    check('record Cmd+X retains its source until paste', countEntries() === before + 1)
    await key('v')
    await save(before + 1)
    check('record cut/paste does not duplicate or remove the record', countEntries() === before + 1)
    await delay(650)
    await click('[data-add-entry]')
    await delay(650)
    await click('[data-add-entry]')
    await delay(650)
    await click('.page-head h1')
    await context(false, false)
    await key('z')
    await save(before + 2)
    await key('z', { shift: true })
    await save(before + 3)
    check('non-input Cmd+Z/Shift+Z dispatch one project undo/redo', true)

    await settings()
    await shortcut('undo', 'change', 'f6', { command: false })
    await wait(() => read(prefsFile)?.shortcuts?.undo?.[0] === 'F6', 'persisted F6 undo')
    await nav('Corpus')
    await until('!!document.querySelector("#st-text")')
    await editCase('textarea after project undo rebound to F6', '#st-text')
    await nav('Lexicon')
    await delay(650)
    const customBefore = countEntries()
    await click('[data-add-entry]')
    await delay(650)
    await click('[data-add-entry]')
    await delay(650)
    await click('.page-head h1')
    await context(false, false)
    await key('z')
    await delay(150)
    await save(customBefore + 2)
    check('old non-input Cmd+Z no longer runs rebound project undo', true)
    // QA只观察真正的 AppKit 按键、已发送的 IPC、renderer 执行次数与落盘结果。
    // 收集详细证据放在按键与保存均已结束后，以免给产品额外的等待时间。
    const transport = win.webContents.debugger
    const forwarded = []
    const originalSend = win.webContents.send
    win.webContents.send = function (channel, ...args) {
      if (channel === 'app:historyFunctionKey') forwarded.push(args[0]?.action)
      return originalSend.call(this, channel, ...args)
    }
    const diagnostics = async (label, name, modifiers, expected) => {
      setPhase(label)
      const from = forwarded.length
      await transport.sendCommand('Profiler.takePreciseCoverage')
      try {
        await key(name, modifiers)
        await save(expected)
      } finally {
        const coverage = (await transport.sendCommand('Profiler.takePreciseCoverage')).result
        const entries = coverage.flatMap((script) => script.functions)
        const calls = (symbol) =>
          entries
            .filter((f) => f.functionName === symbol)
            .reduce((n, f) => n + (f.ranges[0]?.count ?? 0), 0)
        historyDelivery.push({
          label,
          mainForwarded: forwarded.slice(from),
          rendererReceived: calls('dispatchHistoryFunctionKey'),
          undoDispatched: calls('undoLocal'),
          redoDispatched: calls('redoLocal'),
          renderer: await evaluate(
            `(()=>{const el=document.activeElement;return{focus:el?.outerHTML?.slice(0,200),count:document.querySelector('[data-analysis-search-count]')?.textContent,saveBusy:document.querySelector('[data-save-project]')?.getAttribute('aria-busy')}})()`
          ),
          saved: countEntries(),
          expected,
          completedWrites: writeState()
        })
      }
    }
    try {
      await transport.sendCommand('Profiler.enable')
      await transport.sendCommand('Profiler.startPreciseCoverage', {
        callCount: true,
        detailed: false
      })
      await diagnostics('rebound project undo', 'f6', { command: false }, customBefore + 1)
      await diagnostics('project redo after rebound undo', 'y', {}, customBefore + 2)
    } finally {
      win.webContents.send = originalSend
      await transport.sendCommand('Profiler.stopPreciseCoverage').catch(() => {})
      await transport.sendCommand('Profiler.disable').catch(() => {})
    }
    check('native F6 and project Cmd+Y undo/redo exactly once', true)
    await settings()
    await shortcut('undo', 'clear')
    await wait(() => read(prefsFile)?.shortcuts?.undo?.length === 0, 'cleared undo persisted')
    await nav('Lexicon')
    await click('.page-head h1')
    await context(false, false)
    await key('f6', { command: false })
    await delay(150)
    await save(customBefore + 2)
    check('clearing the binding removes the old native F6 action', true)
    await settings()
    await shortcut('undo', 'restore')
    await wait(
      () => !Object.hasOwn(read(prefsFile)?.shortcuts ?? {}, 'undo'),
      'default undo restored'
    )
    await shortcut('recordCopy', 'change', 'c', { shift: true })
    await wait(
      () => read(prefsFile)?.shortcuts?.recordCopy?.[0] === 'Mod+Shift+C',
      'custom record copy persisted'
    )
    await nav('Lexicon')
    await click('tr[data-id] td.lemma')
    await context(false, false)
    clipboard.writeText('native-old-copy-sentinel')
    await key('c')
    await delay(150)
    check(
      'old record Cmd+C does not execute a rebound record copy',
      clipboard.readText() === 'native-old-copy-sentinel'
    )
    await key('c', { shift: true })
    await wait(() => clipboard.readText() !== 'native-old-copy-sentinel', 'new native record copy')
    const customCopyBefore = countEntries()
    await key('v')
    await save(customCopyBefore + 1)
    check('native recorded Cmd+Shift+C copies one record', true)
    await installPanel()
    await editCase('input after record copy rebound', '#native-input')
    await removePanel()
    check('all native events stayed in one own key window', windows.size === 1)
  } catch (error) {
    onFailureState?.({ phase, historyDelivery, state: await editorState().catch(() => null) })
    throw error
  } finally {
    native.restoreClipboard()
    clipboardRestored = true
    await removePanel().catch(() => {})
  }
  return {
    driver: 'NSApplication.sendEvent NSEvent',
    historyDelivery,
    keyCount,
    eventCount,
    clipboardRestored,
    checks
  }
}
