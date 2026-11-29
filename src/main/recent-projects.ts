import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import lockfile from 'proper-lockfile'
import { atomicWrite, projectRealPath } from './project-files'
import { ProjectActivity, projectIdentity, projectLockKey } from './project-activity'
import type {
  ManagedRecentEntry,
  RecentProjectError,
  RecentProjectInfo,
  RecentProjectRequest,
  RecentProjectResult
} from '../shared/recent-projects'

interface Snapshot {
  path: string
  real: string
  data: Buffer
  hash: string
  size: number
  mtime: number
  ino: number
  dev: number
  mode: number
  kind: RecentProjectInfo['kind']
  name: string
  object?: Record<string, unknown>
}
type Fingerprint = Omit<Snapshot, 'data' | 'object'>
const fingerprint = (s: Snapshot): Fingerprint => ({
  path: s.path,
  real: s.real,
  hash: s.hash,
  size: s.size,
  mtime: s.mtime,
  ino: s.ino,
  dev: s.dev,
  mode: s.mode,
  kind: s.kind,
  name: s.name
})
interface Dependencies {
  getRecent(): Promise<ManagedRecentEntry[]>
  mutateRecent(change: (list: ManagedRecentEntry[]) => ManagedRecentEntry[]): Promise<void>
  chooseDirectory(): Promise<string | null>
  reveal(path: string): void
  trash(path: string): Promise<void>
  activity: ProjectActivity
  lockDirectory?: string
}
class Rejected extends Error {
  constructor(readonly reason: RecentProjectError) {
    super(reason)
  }
}
const hash = (data: Buffer): string => createHash('sha256').update(data).digest('hex')
const samePath = (a: string, b: string): boolean =>
  projectIdentity(resolve(a)) === projectIdentity(resolve(b))
const safeName = (name: unknown): name is string =>
  typeof name === 'string' &&
  !!name.trim() &&
  name.trim().length <= 200 &&
  !Array.from(name).some((character) => character.charCodeAt(0) < 32)

/** 不读取目录树；只有完整单文件工程才允许改动，清单/目录仅可定位与移除记录。 */
async function snapshot(path: string, fallbackName: string): Promise<Snapshot> {
  const before = await fs.lstat(path)
  if (before.isSymbolicLink()) throw new Rejected('unsupported')
  const real = await projectRealPath(path)
  if (!before.isFile())
    return {
      path,
      real,
      data: Buffer.alloc(0),
      hash: '',
      size: before.size,
      mtime: before.mtimeMs,
      ino: before.ino,
      dev: before.dev,
      mode: before.mode,
      kind: 'unsupported',
      name: fallbackName
    }
  const data = await fs.readFile(path),
    after = await fs.lstat(path)
  if (
    after.isSymbolicLink() ||
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs
  )
    throw new Rejected('changed')
  const result: Snapshot = {
    path,
    real,
    data,
    hash: hash(data),
    size: after.size,
    mtime: after.mtimeMs,
    ino: after.ino,
    dev: after.dev,
    mode: after.mode,
    kind: 'unsupported',
    name: fallbackName
  }
  const text = data.toString('utf8').replace(/^\uFEFF/, '')
  if (/^QONLANG-VIEW:1:[A-Za-z0-9+/=\r\n]+$/.test(text)) return { ...result, kind: 'sealed' }
  try {
    const object = JSON.parse(text),
      meta = object?.meta
    if (
      meta &&
      typeof meta.id === 'string' &&
      typeof meta.name === 'string' &&
      typeof object.schemaVersion === 'number' &&
      ['languages', 'lexemes', 'morphemes', 'ruleSets'].every((key) => Array.isArray(object[key]))
    )
      return { ...result, kind: 'file', name: meta.name || fallbackName, object }
  } catch {
    /* 非完整工程不能当成项目文件操作。 */
  }
  return result
}
const sameSnapshot = (a: Fingerprint, b: Fingerprint): boolean =>
  a.real === b.real &&
  a.hash === b.hash &&
  a.size === b.size &&
  a.mtime === b.mtime &&
  a.ino === b.ino &&
  a.dev === b.dev &&
  a.kind === b.kind

export class RecentProjectManager {
  private inspected = new Map<string, { token: string; fingerprint: Fingerprint }>()
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private deps: Dependencies) {}
  handle(input: unknown): Promise<RecentProjectResult> {
    const run = this.queue.catch(() => {}).then(() => this.execute(input))
    this.queue = run
    return run
  }
  private async registered(request: RecentProjectRequest): Promise<ManagedRecentEntry> {
    const entry = request?.entry
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      !isAbsolute(entry.path) ||
      entry.path.includes('\0')
    )
      throw new Rejected('not-recent')
    const found = (await this.deps.getRecent()).find(
      (r) => r.path && samePath(r.path, entry.path!) && r.openedAt === entry.openedAt
    )
    if (!found) throw new Rejected('not-recent')
    return found
  }
  private async assertCurrent(expected: Snapshot): Promise<void> {
    if (!sameSnapshot(expected, await snapshot(expected.path, expected.name)))
      throw new Rejected('changed')
    if (await this.deps.activity.isOpen(expected.real)) throw new Rejected('busy')
  }
  private replaceRecent(from: string, next: ManagedRecentEntry, openedAt: string): Promise<void> {
    return this.deps.mutateRecent((list) => {
      let found = false
      const result = list.map((entry) => {
        if (!entry.path || !samePath(entry.path, from) || entry.openedAt !== openedAt) return entry
        found = true
        return next
      })
      if (!found) throw new Rejected('changed')
      return result
    })
  }
  private async execute(input: unknown): Promise<RecentProjectResult> {
    try {
      const request = input as RecentProjectRequest
      if (
        !request ||
        !['inspect', 'rename', 'move', 'reveal', 'remove', 'trash'].includes(request.action)
      )
        throw new Rejected('invalid')
      const entry = await this.registered(request),
        path = entry.path!,
        identity = projectIdentity(resolve(path))
      if (request.action === 'remove') {
        await this.deps.mutateRecent((list) =>
          list.filter((r) => !r.path || !samePath(r.path, path))
        )
        this.inspected.delete(identity)
        return { ok: true }
      }
      if (request.action === 'reveal') {
        this.deps.reveal(path)
        return { ok: true }
      }
      const current = await snapshot(path, entry.name)
      if (request.action === 'inspect') {
        const token = randomUUID()
        this.inspected.set(identity, { token, fingerprint: fingerprint(current) })
        while (this.inspected.size > 12) this.inspected.delete(this.inspected.keys().next().value!)
        return {
          ok: true,
          info: {
            token,
            path,
            fileName: basename(path),
            name: current.name,
            kind: current.kind,
            busy: await this.deps.activity.isOpen(current.real)
          }
        }
      }
      const previous = this.inspected.get(identity)
      if (
        !previous ||
        previous.token !== request.token ||
        !sameSnapshot(previous.fingerprint, current)
      )
        throw new Rejected('changed')
      if (
        current.kind === 'unsupported' ||
        (request.action === 'rename' && current.kind !== 'file')
      )
        throw new Rejected('unsupported')
      if (request.action === 'trash' && request.confirmed !== true) throw new Rejected('invalid')
      if (request.action === 'rename' && !safeName(request.name)) throw new Rejected('invalid')
      let target: string | null = null
      if (request.action === 'move') {
        const directory = await this.deps.chooseDirectory()
        if (!directory) return { ok: false, cancelled: true }
        if (!isAbsolute(directory) || !(await fs.stat(directory)).isDirectory())
          throw new Rejected('invalid')
        target = join(directory, basename(path))
      } else if (request.action === 'rename') target = path
      await this.registered(request)
      await this.assertCurrent(current)
      const lockDirectory = this.deps.lockDirectory ?? join(tmpdir(), 'qonlang-project-locks-v1')
      await fs.mkdir(lockDirectory, { recursive: true, mode: 0o700 })
      const targetReal = target
        ? join(await projectRealPath(dirname(target)), basename(target))
        : null
      const identities = [
        ...new Set([current.real, ...(targetReal ? [targetReal] : [])].map(projectIdentity))
      ].sort()
      const releases: (() => Promise<void>)[] = []
      try {
        for (const identity of identities)
          releases.push(
            await lockfile.lock(join(lockDirectory, projectLockKey(identity)), {
              realpath: false,
              stale: 30000,
              retries: 0
            })
          )
      } catch (error) {
        for (const release of releases.reverse()) await release().catch(() => {})
        if ((error as NodeJS.ErrnoException).code === 'ELOCKED') throw new Rejected('busy')
        throw error
      }
      try {
        await this.assertCurrent(current)
        if (request.action === 'trash') {
          await this.deps.mutateRecent((list) =>
            list.filter((r) => !r.path || !samePath(r.path, path))
          )
          try {
            await this.assertCurrent(current)
            await this.deps.trash(path)
          } catch (error) {
            await this.deps.mutateRecent((list) => [
              entry,
              ...list.filter((r) => !r.path || !samePath(r.path, path))
            ])
            throw error
          }
          this.inspected.delete(identity)
          return { ok: true }
        }
        if (!target) throw new Rejected('invalid')
        const renamed = request.action === 'rename',
          name = renamed ? request.name!.trim() : entry.name
        const next: ManagedRecentEntry = { ...entry, path: target, name }
        let data = current.data
        if (renamed) {
          const object = current.object!,
            meta = object.meta as Record<string, unknown>
          object.meta = { ...meta, name, updatedAt: new Date().toISOString() }
          const ending = current.data.includes(Buffer.from('\r\n')) ? '\r\n' : '\n'
          data = Buffer.from((JSON.stringify(object, null, 2) + '\n').replace(/\n/g, ending))
        }
        if (samePath(target, path)) {
          if (!renamed || data.equals(current.data)) return { ok: true, entry }
          await this.replaceRecent(path, next, entry.openedAt)
          try {
            await this.assertCurrent(current)
            await atomicWrite(path, data.toString('utf8'))
          } catch (error) {
            await this.deps.mutateRecent((list) =>
              list.map((r) => (r.path && samePath(r.path, path) ? entry : r))
            )
            throw error
          }
          this.inspected.delete(identity)
          return { ok: true, entry: next }
        }
        let created = false,
          registered = false
        const destinationHash = hash(data)
        let destination: Snapshot | null = null
        let createdIdentity: { dev: number; ino: number; mtime?: number } | null = null
        try {
          const file = await fs.open(target, 'wx', current.mode & 0o777)
          created = true
          try {
            const opened = await file.stat()
            createdIdentity = { dev: opened.dev, ino: opened.ino }
            await file.writeFile(data)
            await file.sync()
          } finally {
            const written = await file.stat().catch(() => null)
            if (written && createdIdentity) createdIdentity.mtime = written.mtimeMs
            await file.close()
          }
          destination = await snapshot(target, next.name)
          if (
            projectIdentity(destination.real) !== projectIdentity(targetReal!) ||
            destination.hash !== destinationHash ||
            destination.size !== data.length
          )
            throw new Rejected('changed')
          await this.assertCurrent(current)
          await this.replaceRecent(path, next, entry.openedAt)
          registered = true
          await this.assertCurrent(current)
          // recent提交期间目标也可能被删、替换或打开；完整副本确认前绝不删除原件。
          await this.assertCurrent(destination)
          await fs.unlink(path)
        } catch (error) {
          let canClean = true
          if (registered) {
            try {
              await this.replaceRecent(target, entry, next.openedAt)
            } catch {
              canClean = false
            }
          }
          if (created && canClean && destination) {
            const saved = await snapshot(target, next.name).catch(() => null)
            if (
              saved &&
              sameSnapshot(saved, destination) &&
              !(await this.deps.activity.isOpen(saved.real))
            )
              await fs.unlink(target).catch(() => {})
          } else if (created && canClean && createdIdentity?.mtime !== undefined) {
            // 半写失败只清理本次wx创建、仍是同一inode且内容仍是本次写入前缀的文件。
            const saved = await fs.lstat(target).catch(() => null),
              real = await projectRealPath(target).catch(() => null)
            if (
              saved?.isFile() &&
              !saved.isSymbolicLink() &&
              saved.dev === createdIdentity.dev &&
              saved.ino === createdIdentity.ino &&
              saved.mtimeMs === createdIdentity.mtime &&
              real &&
              projectIdentity(real) === projectIdentity(targetReal!) &&
              !(await this.deps.activity.isOpen(real))
            ) {
              const partial = await fs.readFile(target).catch(() => null)
              if (
                partial &&
                partial.length <= data.length &&
                partial.equals(data.subarray(0, partial.length))
              )
                await fs.unlink(target).catch(() => {})
            }
          }
          throw error
        }
        this.inspected.delete(identity)
        return { ok: true, entry: next }
      } finally {
        for (const release of releases.reverse()) await release().catch(() => {})
      }
    } catch (error) {
      if (error instanceof Rejected) return { ok: false, error: error.reason }
      const code = (error as NodeJS.ErrnoException).code
      return {
        ok: false,
        error: code === 'EEXIST' ? 'exists' : code === 'ENOENT' ? 'missing' : 'io'
      }
    }
  }
}
