// 本地测试启动器使用。只把本检出目录的规则说明送入本应用自己的测试页面。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
export function watchTrialGuide(app, rendererIndex, docDir) {
  const windows = new Set()
  let timer
  async function update(win) {
    try {
      if (win.isDestroyed()) return
      const url = new URL(win.webContents.getURL())
      if (
        url.protocol !== 'file:' ||
        path.resolve(fileURLToPath(url)) !== path.resolve(rendererIndex)
      )
        return
      const [zh, en] = await Promise.all(
        ['zh', 'en'].map((lang) =>
          fs.promises.readFile(path.join(docDir, 'rule-syntax.' + lang + '.md'), 'utf8')
        )
      )
      if (win.isDestroyed()) return
      const code =
        'window.__qonlangRuleGuide=' +
        JSON.stringify({ zh, en }) +
        ';window.dispatchEvent(new Event("qonlang-rule-guide-changed"));void 0'
      await win.webContents.executeJavaScript(code)
    } catch (err) {
      if (!win.isDestroyed()) console.warn('Rule guide preview: ' + err.message)
    }
  }
  const observer = fs.watch(docDir, (_event, file) => {
    if (file && !/^rule-syntax\.(zh|en)\.md$/.test(String(file))) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      for (const win of windows) void update(win)
    }, 75)
  })
  const attach = (_event, win) => {
    windows.add(win)
    win.webContents.on('did-finish-load', () => void update(win))
    win.once('closed', () => windows.delete(win))
  }
  app.on('browser-window-created', attach)
  app.once('will-quit', () => {
    clearTimeout(timer)
    observer.close()
    app.off('browser-window-created', attach)
  })
}
