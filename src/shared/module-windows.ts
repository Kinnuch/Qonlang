import type { SyncBatch } from './model-sync'
import type { WorkspaceSection, WorkspaceTransfer } from './workspace'

export interface ModuleNavigation {
  section: WorkspaceSection
  target?: { kind: string; id: string; languageId?: string | null; sub?: string }
  location?: unknown
  pluginId?: string
  lexemeDraft?: { definition: Record<string, string> }
}
export interface ModuleWindowInfo {
  id: number
  ownerId: number
  section: WorkspaceSection
  initialState?: WorkspaceTransfer
}
export interface ModuleStatus {
  dirty: boolean
  saving: boolean
  canUndo: boolean
  canRedo: boolean
  lastSavedAt: string | null
  target: { path: string | null; handleKey: string | null; name: string } | null
  example: boolean
}
export interface ModuleSnapshot {
  session: string
  revision: number
  json: string
  status: ModuleStatus
}
export type ModuleCommand =
  'save' | 'saveAs' | 'undo' | 'redo' | 'open' | 'closeProject' | 'closeApplication'
export type ModuleInvoke =
  | { operation: 'open'; section: WorkspaceSection; state?: WorkspaceTransfer }
  | {
      operation: 'drag'
      section: WorkspaceSection
      screenX: number
      screenY: number
      session?: string
      state?: WorkspaceTransfer
    }
  | { operation: 'dock'; session: string; section: WorkspaceSection; state: WorkspaceTransfer }
  | {
      operation: 'drag-preview'
      section: WorkspaceSection | null
      screenX?: number
      screenY?: number
    }
  | { operation: 'attach' }
  | { operation: 'ready'; session: string }
  | { operation: 'navigate-module'; session: string; navigation: ModuleNavigation }
  | { operation: 'edit'; session: string; batch: SyncBatch; context: unknown; force?: boolean }
  | { operation: 'command'; session: string; command: ModuleCommand }
  | { operation: 'reply'; id: string; result: unknown }
  | {
      operation: 'publish'
      session: string
      revision: number
      batch?: SyncBatch
      status?: ModuleStatus
      reset?: boolean
    }
  | {
      operation: 'control'
      command:
        | 'flush-peers'
        | 'freeze-peers'
        | 'unfreeze-peers'
        | 'close-peers'
        | 'disconnect-peers'
        | 'show-owner'
        | 'navigate'
        | 'cancel-close'
      windowId?: number
      location?: unknown
    }
  | { operation: 'close' }
export type ModuleMessage =
  | {
      kind: 'request'
      id: string
      from: number
      operation:
        | 'snapshot'
        | 'edit'
        | 'command'
        | 'flush'
        | 'freeze'
        | 'unfreeze'
        | 'prepare-close'
        | 'dock'
        | 'cache-view'
        | 'cache-conflict'
        | 'navigate-module'
      data?: unknown
    }
  | { kind: 'update'; session: string; revision: number; batch?: SyncBatch; status?: ModuleStatus }
  | { kind: 'peers'; count: number }
  | { kind: 'dock-preview'; section: WorkspaceSection | null }
  | { kind: 'navigate'; location: unknown }
  | { kind: 'disconnected'; reason: string }
