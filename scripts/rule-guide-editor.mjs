// 本地文案台。仅能读写此检出目录的两份规则说明，保存时核对原始版本。
import { createServer } from 'node:http'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { createHash, randomUUID, randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const port = Number(process.argv[2] ?? 10120)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port')
const origin = 'http://127.0.0.1:' + port
const csrf = randomBytes(32).toString('hex')
const files = Object.fromEntries(
  ['zh', 'en'].map((lang) => [
    lang,
    path.join(repo, 'src/renderer/src/assets/docs', 'rule-syntax.' + lang + '.md')
  ])
)
const hash = (text) => createHash('sha256').update(text).digest('hex')
const preview = (
  await build({
    entryPoints: [path.join(repo, 'src/renderer/src/lib/core/ruleGuide.ts')],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false
  })
).outputFiles[0].text
const html = await readFile(path.join(here, 'rule-guide-editor.html'), 'utf8')
const client = await readFile(path.join(here, 'rule-guide-editor-client.mjs'), 'utf8')
const pending = new Set()
const fail = (status, message) => Object.assign(Error(message), { status })
async function serve(req, res) {
  const send = (code, kind, data, headers = {}) => {
    res.writeHead(code, {
      'Content-Type': kind + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    })
    res.end(data)
  }
  if (req.headers.host !== new URL(origin).host) throw fail(403, '不接受这个主机名')
  const url = new URL(req.url, origin)
  if (req.method === 'GET' && url.pathname === '/')
    return send(200, 'text/html', html.replace('__EDITOR_TOKEN__', csrf), {
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    })
  if (req.method === 'GET' && url.pathname === '/client.mjs')
    return send(200, 'text/javascript', client)
  if (req.method === 'GET' && url.pathname === '/preview.mjs')
    return send(200, 'text/javascript', preview)
  const match = /^\/(guide|export)\/(zh|en)(?:\.md)?$/.exec(url.pathname)
  if (!match) throw fail(404, '未找到')
  const [, route, lang] = match,
    file = files[lang]
  if (req.method === 'GET') {
    const text = await readFile(file, 'utf8')
    if (route === 'export')
      return send(200, 'text/markdown', text, {
        'Content-Disposition': 'attachment; filename="Qonlang-rule-syntax.' + lang + '.md"'
      })
    return send(200, 'application/json', JSON.stringify({ text, version: hash(text) }))
  }
  if (req.method !== 'PUT' || route !== 'guide') throw fail(405, '方法不支持')
  if (req.headers.origin !== origin || req.headers['x-editor-token'] !== csrf)
    throw fail(403, '请从本机文案台保存')
  const buffers = []
  let size = 0
  for await (const buffer of req) {
    size += buffer.length
    if (size > 1024 * 1024) throw fail(413, '文档超过 1 MiB')
    buffers.push(buffer)
  }
  const text = Buffer.concat(buffers).toString('utf8')
  if (!text.trim()) throw fail(400, '文档为空')
  if (pending.has(lang)) throw fail(409, '其他保存操作正在进行，请稍后再试')
  pending.add(lang)
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    const before = await readFile(file, 'utf8')
    if (req.headers['if-match'] !== hash(before))
      throw fail(409, '原文已有新版本。请先下载当前草稿，再重新载入对照。')
    if (before !== text) {
      await writeFile(tmp, text, { flag: 'wx' })
      await rename(tmp, file)
    }
    return send(200, 'application/json', JSON.stringify({ version: hash(text) }))
  } finally {
    pending.delete(lang)
    await unlink(tmp).catch(() => {})
  }
}
createServer((req, res) => {
  serve(req, res).catch((err) => {
    if (!res.headersSent)
      res.writeHead(err.status ?? 500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(err.status ? err.message : '读写文档失败')
  })
}).listen(port, '127.0.0.1', () => console.log(origin))
