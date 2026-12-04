import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import {
  normalizeWorkspaceState,
  validWorkspaceIdentity,
  type WorkspaceIdentity,
  type WorkspaceRequest,
  type WorkspaceState
} from '../shared/workspace'
import { atomicWrite, projectRealPath } from './project-files'

/** 每个工程位置一个原子文件；恢复快照没有文件目标时可按项目ID找最近位置。 */
export class WorkspaceStore {
  private writes = new Map<string, Promise<unknown>>()
  private indexWrite: Promise<unknown> = Promise.resolve()
  private requests: Promise<unknown> = Promise.resolve()
  constructor(private directory: string) {}
  private async key(identity: WorkspaceIdentity): Promise<string> {
    let target = identity.handleKey ?? ''
    if (identity.path) {
      try {
        target = await projectRealPath(identity.path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        target = resolve(identity.path)
      }
      if (process.platform === 'win32') target = target.toLowerCase()
    }
    return createHash('sha256')
      .update(identity.projectId + '\0' + target)
      .digest('hex')
  }
  async load(identity: WorkspaceIdentity): Promise<WorkspaceState | null> {
    if (!validWorkspaceIdentity(identity)) return null
    let key = await this.key(identity)
    if (!identity.path && !identity.handleKey) {
      try {
        const index = JSON.parse(await fs.readFile(join(this.directory, 'index.json'), 'utf8'))
        if (
          typeof index[identity.projectId] === 'string' &&
          /^[a-f0-9]{64}$/.test(index[identity.projectId])
        )
          key = index[identity.projectId]
      } catch {
        /* 尚无本机位置文件。 */
      }
    }
    await this.writes.get(key)?.catch(() => {})
    try {
      return normalizeWorkspaceState(
        JSON.parse(await fs.readFile(join(this.directory, key + '.json'), 'utf8')),
        identity.projectId
      )
    } catch {
      return null
    }
  }
  async save(
    identity: WorkspaceIdentity,
    state: WorkspaceState,
    positionOnly = false
  ): Promise<boolean> {
    if (!validWorkspaceIdentity(identity)) return false
    const normalized = normalizeWorkspaceState(state, identity.projectId)
    if (!normalized) return false
    const key = await this.key(identity),
      previous = this.writes.get(key) ?? Promise.resolve()
    const write = previous
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(this.directory, { recursive: true })
        const file = join(this.directory, key + '.json')
        let previous: WorkspaceState | null = null
        try {
          previous = normalizeWorkspaceState(
            JSON.parse(await fs.readFile(file, 'utf8')),
            identity.projectId
          )
        } catch {
          /* 尚无本机位置文件。 */
        }
        const merged = {
          ...normalized,
          section: positionOnly && previous ? previous.section : normalized.section,
          views: { ...previous?.views, ...normalized.views }
        }
        await atomicWrite(file, JSON.stringify(merged))
        // 索引只用于无目标的恢复快照；不读写项目文件。
        const indexWrite = this.indexWrite
          .catch(() => {})
          .then(async () => {
            let index: Record<string, string> = {}
            try {
              index = JSON.parse(await fs.readFile(join(this.directory, 'index.json'), 'utf8'))
            } catch {
              /* 尚无本机位置文件。 */
            }
            Object.defineProperty(index, identity.projectId, {
              value: key,
              enumerable: true,
              configurable: true,
              writable: true
            })
            await atomicWrite(join(this.directory, 'index.json'), JSON.stringify(index))
          })
        this.indexWrite = indexWrite
        await indexWrite
      })
    this.writes.set(key, write)
    try {
      await write
      return true
    } finally {
      if (this.writes.get(key) === write) this.writes.delete(key)
    }
  }
  request(request: WorkspaceRequest): Promise<WorkspaceState | null | boolean> {
    // 先登记操作次序，再异步解析真实路径；快速关开同一工程也能读到刚发出的保存。
    const task = this.requests
      .catch(() => {})
      .then<WorkspaceState | null | boolean>(() =>
        request.operation === 'load'
          ? this.load(request.identity)
          : this.save(request.identity, request.state, request.positionOnly === true)
      )
    this.requests = task
    return task
  }
}
