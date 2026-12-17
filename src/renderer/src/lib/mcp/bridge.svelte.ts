/** MCP 的渲染端。所有工程写入复用编辑、撤销和存盘流程。 */
import { platform } from '$lib/platform'
import { projectState } from '$lib/state/project.svelte'
import { ui } from '$lib/state/ui.svelte'
import { t, i18n } from '$lib/i18n/index.svelte'
import { mcpTools, type McpContext, type McpToolDef } from './tools'
import { desktopCommand, recentProjectName } from './desktop'
import { buildReview } from './review'
import { safeInput, strictKeys, type Obj, isObj } from './recordSchema'

interface McpRequest {
  id: number
  kind: 'list' | 'call'
  name: string
  args: Obj
  expiresAt: number
  generation: number
}

export const pluginMcpTools = $state<{ pluginId: string; tool: McpToolDef }[]>([])
const builtins = mcpTools()
function allTools(): McpToolDef[] {
  const names = new Set(builtins.map((t) => t.name))
  return [
    ...builtins,
    ...pluginMcpTools.flatMap(({ tool }) => {
      if (names.has(tool.name)) return []
      names.add(tool.name)
      return [tool]
    })
  ]
}
function context(tool: McpToolDef, valid: () => void): McpContext {
  return {
    project: () => {
      const p = projectState.project
      if (!p) throw new Error(t('mcp.noProject'))
      return p
    },
    edit: (fn) => {
      valid()
      const p = projectState.project
      if (!p) throw new Error(t('mcp.noProject'))
      if (!tool.write || projectState.readOnly) throw new Error(t('readonly.blocked'))
      projectState.transaction(() => {
        fn(p)
        if (
          projectState.currentLanguageId &&
          !p.languages.some((l) => l.id === projectState.currentLanguageId)
        )
          projectState.currentLanguageId =
            p.settings.defaultLanguageId ?? p.languages[0]?.id ?? null
        projectState.touch()
      })
    },
    currentLanguageId: () => projectState.currentLanguageId,
    revision: () => projectState.calculationRevision,
    workspace: (name, args) => {
      valid()
      if (tool.name !== name || !builtins.includes(tool))
        throw Error(t('mcp.unknownTool', { name }))
      return desktopCommand(name, args)
    }
  }
}
let logId = 0
export const mcpLog = $state<{ id: number; at: number; name: string; ok: boolean; note: string }[]>(
  []
)
function log(name: string, ok: boolean, note: string): void {
  mcpLog.unshift({ id: ++logId, at: Date.now(), name, ok, note: note.slice(0, 500) })
  if (mcpLog.length > 30) mcpLog.length = 30
}
let writing = false
const hasDeletion = (args: Obj): boolean =>
  Array.isArray(args.operations) &&
  args.operations.some((op) => isObj(op) && op.action === 'delete')
async function handle(req: McpRequest): Promise<void> {
  // Svelte 代理不能跨 IPC。先将所有响应转换为普通 JSON。
  const reply = (result: unknown, error?: string): void => {
    const plain = result === undefined ? null : JSON.parse(JSON.stringify(result))
    void platform.mcpReply(req.id, plain, error)
  }
  let acquired = false
  try {
    const all = allTools()
    if (req.kind === 'list') {
      reply(
        all.map((tool) => ({
          name: tool.name,
          description:
            tool.description +
            (tool.destructive ? t('mcp.confirmSuffix') : tool.write ? t('mcp.writeSuffix') : ''),
          inputSchema: tool.inputSchema,
          annotations: {
            readOnlyHint: !tool.write,
            destructiveHint: !!tool.destructive || tool.name === 'apply_changes'
          }
        }))
      )
      return
    }
    const tool = all.find((t) => t.name === req.name)
    if (!tool) throw Error(t('mcp.unknownTool', { name: req.name }))
    safeInput(req.args)
    if (builtins.includes(tool))
      strictKeys(req.args, Object.keys(tool.inputSchema.properties as Obj))
    const p = projectState.project,
      revision = projectState.calculationRevision,
      language = projectState.currentLanguageId
    if (!p && !tool.allowWithoutProject && builtins.includes(tool)) throw Error(t('mcp.noProject'))
    if (
      ((tool.write && !tool.allowReadOnly) || tool.name === 'export_data') &&
      projectState.readOnly
    )
      throw Error(t('readonly.blocked'))
    const valid = (): void => {
      if (
        Date.now() >= req.expiresAt ||
        p !== projectState.project ||
        (tool.write &&
          (revision !== projectState.calculationRevision ||
            language !== projectState.currentLanguageId))
      )
        throw Error(t('mcp.stale'))
    }
    if (tool.write) {
      if (writing || ui.confirmReq || ui.chooseReq || ui.promptReq) throw Error(t('mcp.busy'))
      writing = acquired = true
      if (
        tool.destructive ||
        hasDeletion(req.args) ||
        req.args.action === 'remove' ||
        req.args.retention === 'replace-all' ||
        ui.prefs.mcpConfirmWrites !== false
      ) {
        const review = buildReview(p, req.name, req.args, i18n.locale, t, {
          languageId: language,
          recentName: recentProjectName(req.args.recentId)
        })
        const accepted = ui.confirm(t('mcp.reviewTitle'), '', '', review)
        const dialog = ui.confirmReq as { resolve: (ok: boolean) => void } | null
        const expire = setTimeout(
          () => {
            if (ui.confirmReq === dialog && dialog) {
              ui.confirmReq = null
              dialog.resolve(false)
            }
          },
          Math.max(0, req.expiresAt - Date.now() - 100)
        )
        let ok = false
        try {
          ok = await accepted
        } finally {
          clearTimeout(expire)
        }
        if (!ok) throw Error(t('mcp.declined'))
      }
      const current = await platform.mcpStatus()
      if (!current.running || current.generation !== req.generation) throw Error(t('mcp.stale'))
      valid()
    }
    const result = await tool.run(req.args, context(tool, valid))
    reply(result)
    log(req.name, true, tool.write ? t('mcp.wrote') : '')
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    log(req.name || 'list', false, message)
    reply(null, message)
  } finally {
    if (acquired) writing = false
  }
}
let wired = false
export function wireMcp(): void {
  if (wired) return
  wired = true
  platform.onMcpRequest((req) => void handle(req as McpRequest))
}
