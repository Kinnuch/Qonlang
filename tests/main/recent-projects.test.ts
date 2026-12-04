import { afterEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import lockfile from 'proper-lockfile'
import { RecentProjectManager } from '../../src/main/recent-projects'
import { ProjectActivity, projectLockKey } from '../../src/main/project-activity'
import type { ManagedRecentEntry, RecentProjectAction } from '../../src/shared/recent-projects'

const owned: string[] = [],
  activities: ProjectActivity[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const activity of activities.splice(0)) activity.clearSync()
  for (const directory of owned.splice(0)) {
    if (
      !resolve(directory).startsWith(resolve(tmpdir()) + '\\') &&
      !resolve(directory).startsWith(resolve(tmpdir()) + '/')
    )
      throw Error('Unexpected test cleanup path')
    if (!basename(directory).startsWith('qonlang-recent-test-'))
      throw Error('Unexpected owned directory')
    await fs.rm(directory, { recursive: true, force: true })
  }
})
const valid = (name = 'Original') =>
  JSON.stringify({
    schemaVersion: 1,
    meta: { id: 'project', name, updatedAt: 'old' },
    languages: [],
    lexemes: [],
    morphemes: [],
    ruleSets: [],
    customUnchanged: { exact: ['keep', 7] }
  })
async function fixture() {
  const root = await fs.mkdtemp(join(tmpdir(), 'qonlang-recent-test-'))
  owned.push(root)
  const source = join(root, 'original.laim.json'),
    destination = join(root, 'destination'),
    locks = join(root, 'locks'),
    markers = join(root, 'markers'),
    recycle = join(root, 'recycle')
  await Promise.all([fs.mkdir(destination), fs.mkdir(locks), fs.mkdir(recycle)])
  const content = valid()
  await fs.writeFile(source, content)
  const unrelated = join(root, 'private-not-project.txt')
  await fs.writeFile(unrelated, 'UNRELATED')
  let recent: ManagedRecentEntry[] = [
    { name: 'Original', path: source, handleKey: null, openedAt: '2026-11-28T00:00:00Z' }
  ]
  const entry = recent[0],
    activity = new ProjectActivity(markers)
  activities.push(activity)
  let hook: (() => Promise<void>) | undefined,
    selected: string | null = destination
  const reveal = vi.fn(),
    trash = vi.fn(async (file: string) => {
      await fs.rename(file, join(recycle, basename(file)))
    })
  const manager = new RecentProjectManager({
    getRecent: async () => recent,
    mutateRecent: async (change) => {
      recent = change(recent)
      const once = hook
      hook = undefined
      await once?.()
    },
    chooseDirectory: async () => selected,
    reveal,
    trash,
    activity,
    lockDirectory: locks
  })
  const token = async () => {
    const result = await manager.handle({ action: 'inspect', entry })
    expect(result.ok).toBe(true)
    return result.info!.token
  }
  const run = async (action: RecentProjectAction, extra: Record<string, unknown> = {}) =>
    manager.handle({ action, entry, token: await token(), ...extra })
  return {
    root,
    source,
    content,
    destination,
    target: join(destination, basename(source)),
    unrelated,
    locks,
    markers,
    recycle,
    entry,
    activity,
    manager,
    reveal,
    trash,
    token,
    run,
    recent: () => recent,
    setHook: (fn: () => Promise<void>) => {
      hook = fn
    },
    choose: (dir: string | null) => {
      selected = dir
    }
  }
}

describe('首页单文件工程管理', () => {
  it('持久化重命名只改内部名称，扩展名/大小写不猜测，原文件名与未知字段保留', async () => {
    const f = await fixture()
    const result = await f.run('rename', { name: 'ORIGINAL.laim.json' })
    expect(result.ok).toBe(true)
    expect(result.entry?.path).toBe(f.source)
    const saved = JSON.parse(await fs.readFile(f.source, 'utf8'))
    expect(saved.meta.name).toBe('ORIGINAL.laim.json')
    expect(saved.customUnchanged).toEqual({ exact: ['keep', 7] })
    expect(await fs.readdir(f.root)).not.toContain('ORIGINAL.laim.json.laim.json')
    expect(f.recent()[0].name).toBe('ORIGINAL.laim.json')
    expect(await fs.readFile(f.unrelated, 'utf8')).toBe('UNRELATED')
  })
  it('移动只移这一个工程，保字节与文件名，最近路径同步更新', async () => {
    const f = await fixture(),
      result = await f.run('move')
    expect(result.ok).toBe(true)
    expect(result.entry?.path).toBe(f.target)
    await expect(fs.access(f.source)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(f.target, 'utf8')).toBe(f.content)
    expect(f.recent()[0].path).toBe(f.target)
    expect(await fs.readFile(f.unrelated, 'utf8')).toBe('UNRELATED')
  })
  it('目标已有文件绝不覆盖，取消不改源和最近记录', async () => {
    const f = await fixture()
    await fs.writeFile(f.target, 'DESTINATION USER FILE')
    expect(await f.run('move')).toMatchObject({ ok: false, error: 'exists' })
    expect(await fs.readFile(f.target, 'utf8')).toBe('DESTINATION USER FILE')
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
    f.choose(null)
    expect(await f.run('move')).toMatchObject({ ok: false, cancelled: true })
    expect(f.recent()[0].path).toBe(f.source)
  })
  it('只能对已登记的同一条记录操作，未知路径/错误token/外部修改均拒绝', async () => {
    const f = await fixture(),
      token = await f.token()
    expect(
      await f.manager.handle({
        action: 'trash',
        entry: { ...f.entry, path: f.unrelated },
        token,
        confirmed: true
      })
    ).toMatchObject({ ok: false, error: 'not-recent' })
    expect(
      await f.manager.handle({ action: 'move', entry: f.entry, token: 'wrong' })
    ).toMatchObject({ ok: false, error: 'changed' })
    await fs.writeFile(f.source, valid('External change'))
    expect(
      await f.manager.handle({ action: 'rename', entry: f.entry, token, name: 'new' })
    ).toMatchObject({ ok: false, error: 'changed' })
    expect(JSON.parse(await fs.readFile(f.source, 'utf8')).meta.name).toBe('External change')
  })
  it('仅移除最近记录不删除文件；定位只使用已登记路径', async () => {
    const f = await fixture()
    expect(await f.manager.handle({ action: 'reveal', entry: f.entry })).toMatchObject({ ok: true })
    expect(f.reveal).toHaveBeenCalledWith(f.source)
    expect(await f.manager.handle({ action: 'remove', entry: f.entry })).toMatchObject({ ok: true })
    expect(f.recent()).toEqual([])
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
    expect(f.trash).not.toHaveBeenCalled()
  })
  it('实际回收必须明确确认，成功后移除记录；系统回收失败保留源和记录', async () => {
    const f = await fixture()
    expect(await f.run('trash')).toMatchObject({ ok: false, error: 'invalid' })
    f.trash.mockRejectedValueOnce(new Error('Recycle unavailable'))
    expect(await f.run('trash', { confirmed: true })).toMatchObject({ ok: false, error: 'io' })
    expect(f.recent()[0].path).toBe(f.source)
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
    expect(await f.run('trash', { confirmed: true })).toMatchObject({ ok: true })
    expect(f.recent()).toEqual([])
    expect(await fs.readFile(join(f.recycle, basename(f.source)), 'utf8')).toBe(f.content)
    expect(await fs.readFile(f.unrelated, 'utf8')).toBe('UNRELATED')
  })
  it('目录与project.json清单只可定位或移除，绝不移动/回收混存目录内容', async () => {
    const f = await fixture()
    await fs.writeFile(
      f.source,
      JSON.stringify({ schemaVersion: 1, meta: { id: 'folder', name: 'Folder' }, settings: {} })
    )
    expect((await f.manager.handle({ action: 'inspect', entry: f.entry })).info?.kind).toBe(
      'unsupported'
    )
    expect(await f.run('move')).toMatchObject({ ok: false, error: 'unsupported' })
    expect(await f.run('trash', { confirmed: true })).toMatchObject({
      ok: false,
      error: 'unsupported'
    })
    expect(await fs.readFile(f.unrelated, 'utf8')).toBe('UNRELATED')
    await fs.unlink(f.source)
    await fs.mkdir(f.source)
    expect((await f.manager.handle({ action: 'inspect', entry: f.entry })).info?.kind).toBe(
      'unsupported'
    )
    expect(await f.run('trash', { confirmed: true })).toMatchObject({
      ok: false,
      error: 'unsupported'
    })
    expect(f.trash).not.toHaveBeenCalled()
  })
  it.runIf(process.platform === 'win32')(
    'VirtIO 路径回退保留工程占用保护及最近项目管理',
    async () => {
      const f = await fixture()
      const other = new ProjectActivity(f.markers)
      activities.push(other)
      vi.spyOn(fs, 'realpath').mockRejectedValue(
        Object.assign(Error('realpath'), { code: 'UNKNOWN' })
      )
      await other.setActive(f.source)
      expect((await f.manager.handle({ action: 'inspect', entry: f.entry })).info?.busy).toBe(true)
      expect(await f.run('move')).toMatchObject({ ok: false, error: 'busy' })
      await other.setActive(null)
      expect(await f.run('rename', { name: 'Renamed' })).toMatchObject({ ok: true })
      expect(await f.run('move')).toMatchObject({ ok: true })
      expect(f.recent()[0].path).toBe(f.target)
      expect(JSON.parse(await fs.readFile(f.target, 'utf8')).meta.name).toBe('Renamed')
    }
  )
  it('打开中的工程（含另一个实例标记）不能改名/移动/回收', async () => {
    const f = await fixture(),
      other = new ProjectActivity(f.markers)
    activities.push(other)
    await other.setActive(f.source)
    expect((await f.manager.handle({ action: 'inspect', entry: f.entry })).info?.busy).toBe(true)
    for (const action of ['rename', 'move', 'trash'] as const)
      expect(await f.run(action, { name: 'new', confirmed: true })).toMatchObject({
        ok: false,
        error: 'busy'
      })
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
    await other.setActive(null)
    expect(await f.run('move')).toMatchObject({ ok: true })
  })
  it.each(['source', 'target'])('已持有%s写锁时拒绝管理，源与目标均不变', async (which) => {
    const f = await fixture(),
      real =
        which === 'source'
          ? await fs.realpath(f.source)
          : join(await fs.realpath(f.destination), basename(f.source))
    const release = await lockfile.lock(join(f.locks, projectLockKey(real)), { realpath: false })
    try {
      expect(await f.run('move')).toMatchObject({ ok: false, error: 'busy' })
      expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
      await expect(fs.access(f.target)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await release()
    }
  })
})

describe('移动提交前的故障注入', () => {
  it.each(['deleted', 'replaced', 'modified'])(
    'recent已改后目标被%s，仍保留源、回退记录且不删替换内容',
    async (kind) => {
      const f = await fixture()
      f.setHook(async () => {
        if (kind !== 'modified') await fs.unlink(f.target)
        if (kind !== 'deleted') await fs.writeFile(f.target, 'THIRD PARTY CONTENT')
      })
      const result = await f.run('move')
      expect(result.ok).toBe(false)
      expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
      expect(f.recent()[0].path).toBe(f.source)
      if (kind === 'deleted')
        await expect(fs.access(f.target)).rejects.toMatchObject({ code: 'ENOENT' })
      else expect(await fs.readFile(f.target, 'utf8')).toBe('THIRD PARTY CONTENT')
    }
  )
  it('目标被另一个窗口打开后保留其副本，不删源或接管它', async () => {
    const f = await fixture(),
      other = new ProjectActivity(f.markers)
    activities.push(other)
    f.setHook(() => other.setActive(f.target))
    expect(await f.run('move')).toMatchObject({ ok: false, error: 'busy' })
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
    expect(await fs.readFile(f.target, 'utf8')).toBe(f.content)
    expect(f.recent()[0].path).toBe(f.source)
  })
  it.each([false, true])('写入中途失败，保留源；第三方替换=%s时清理策略安全', async (replaced) => {
    const f = await fixture(),
      originalOpen = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const file = await originalOpen(...args)
      if (args[0] === f.target && args[1] === 'wx') {
        const originalWrite = file.writeFile.bind(file)
        vi.spyOn(file, 'writeFile').mockImplementation(async (data) => {
          const buffer = Buffer.from(data as Uint8Array)
          await originalWrite(buffer.subarray(0, 16))
          if (replaced) {
            await fs.unlink(f.target)
            await fs.writeFile(f.target, 'FOREIGN REPLACEMENT')
          }
          throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' })
        })
      }
      return file
    })
    expect(await f.run('move')).toMatchObject({ ok: false, error: 'io' })
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
    expect(f.recent()[0].path).toBe(f.source)
    if (replaced) expect(await fs.readFile(f.target, 'utf8')).toBe('FOREIGN REPLACEMENT')
    else await expect(fs.access(f.target)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('活动工程标记失效与IO未知', () => {
  it('标记写失败不影响打开，本实例内存仍保护活动工程', async () => {
    const f = await fixture(),
      broken = join(f.root, 'not-a-directory')
    await fs.writeFile(broken, 'block')
    const activity = new ProjectActivity(broken)
    activities.push(activity)
    await expect(activity.setActive(f.source)).resolves.toBeUndefined()
    expect(await activity.isOpen(await fs.realpath(f.source))).toBe(true)
    activity.clearSync()
    await expect(activity.isOpen(await fs.realpath(f.source))).rejects.toBeTruthy()
  })
  it('已退出进程的残留标记不会阻止操作', async () => {
    const f = await fixture(),
      holder = new ProjectActivity(f.markers),
      reader = new ProjectActivity(f.markers, () => false)
    activities.push(holder, reader)
    await holder.setActive(f.source)
    expect(await reader.isOpen(await fs.realpath(f.source))).toBe(false)
  })
  it.each(['directory', 'marker'])('读取%s出现非ENOENT错误时不能认作未打开', async (which) => {
    const f = await fixture(),
      holder = new ProjectActivity(f.markers)
    activities.push(holder)
    await holder.setActive(f.source)
    if (which === 'directory') {
      const read = fs.readdir.bind(fs)
      vi.spyOn(fs, 'readdir').mockImplementation((...args: Parameters<typeof fs.readdir>) =>
        String(args[0]).startsWith(f.markers)
          ? Promise.reject(Object.assign(new Error('Denied'), { code: 'EACCES' }))
          : read(...args)
      )
    } else {
      const read = fs.readFile.bind(fs)
      vi.spyOn(fs, 'readFile').mockImplementation((...args: Parameters<typeof fs.readFile>) =>
        String(args[0]).startsWith(f.markers)
          ? Promise.reject(Object.assign(new Error('Denied'), { code: 'EIO' }))
          : read(...args)
      )
    }
    expect(await f.manager.handle({ action: 'inspect', entry: f.entry })).toMatchObject({
      ok: false,
      error: 'io'
    })
    expect(await fs.readFile(f.source, 'utf8')).toBe(f.content)
  })
})
