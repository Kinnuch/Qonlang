export interface ManagedRecentEntry {
  name: string
  path: string | null
  handleKey: string | null
  openedAt: string
}
export type RecentProjectAction = 'inspect' | 'rename' | 'move' | 'reveal' | 'remove' | 'trash'
export type RecentProjectError =
  | 'not-recent'
  | 'unsupported'
  | 'busy'
  | 'changed'
  | 'exists'
  | 'missing'
  | 'invalid'
  | 'io'
  | 'desktop-only'
export interface RecentProjectInfo {
  token: string
  path: string
  fileName: string
  name: string
  kind: 'file' | 'sealed' | 'unsupported'
  busy: boolean
}
export interface RecentProjectRequest {
  action: RecentProjectAction
  entry: ManagedRecentEntry
  token?: string
  name?: string
  confirmed?: boolean
}
export interface RecentProjectResult {
  ok: boolean
  cancelled?: boolean
  error?: RecentProjectError
  info?: RecentProjectInfo
  entry?: ManagedRecentEntry
}
