/** 打开工程的非独占标记；不阻止正常打开，只让首页的文件管理避开仍在编辑的工程。 */
import { promises as fs, unlinkSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { projectRealPath } from './project-files'

export const projectIdentity = (path: string): string =>
  process.platform === 'win32' ? path.toLowerCase() : path
export const projectLockKey = (path: string): string =>
  createHash('sha256').update(projectIdentity(path)).digest('hex')
export class ProjectActivity {
  private current: string | null = null
  private generation = 0
  private activeReal: string | null = null
  private instance = randomUUID()
  constructor(
    private root = join(tmpdir(), 'qonlang-open-projects-v1'),
    private alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM'
      }
    }
  ) {}
  async setActive(path: string | null): Promise<void> {
    const generation = ++this.generation,
      previous = this.current
    this.current = null
    this.activeReal = path ? projectIdentity(resolve(path)) : null
    if (previous) await fs.unlink(previous).catch(() => {})
    if (!path) return
    let file: string | null = null
    try {
      const real = await projectRealPath(path),
        directory = join(this.root, projectLockKey(real))
      if (generation !== this.generation) return
      this.activeReal = projectIdentity(real)
      await fs.mkdir(directory, { recursive: true, mode: 0o700 })
      file = join(directory, `${process.pid}-${this.instance}-${generation}.json`)
      await fs.writeFile(file, JSON.stringify({ pid: process.pid, path: projectIdentity(real) }), {
        flag: 'wx',
        mode: 0o600
      })
      if (generation !== this.generation) {
        await fs.unlink(file).catch(() => {})
        return
      }
      this.current = file
    } catch {
      if (file) await fs.unlink(file).catch(() => {})
    }
  }
  async isOpen(real: string): Promise<boolean> {
    if (this.activeReal === projectIdentity(real)) return true
    const directory = join(this.root, projectLockKey(real))
    const names = await fs.readdir(directory).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        // Windows上祖先是普通文件也可能报ENOENT，不把损坏的标记目录视为“没有打开”。
        for (const path of [this.root, directory]) {
          const st = await fs.lstat(path).catch((cause: NodeJS.ErrnoException) => {
            if (cause.code === 'ENOENT') return null
            throw cause
          })
          if (st && (!st.isDirectory() || st.isSymbolicLink()))
            throw new Error('Invalid active project directory')
        }
        return []
      }
      throw error
    })
    for (const name of names) {
      if (!/^\d+-[\w-]+\.json$/.test(name)) continue
      const pid = Number(name.split('-')[0])
      if (!Number.isSafeInteger(pid) || pid <= 0 || pid >= 2147483647 || !this.alive(pid)) continue
      try {
        const file = join(directory, name),
          st = await fs.lstat(file)
        if (!st.isFile() || st.isSymbolicLink() || st.size > 4096)
          throw new Error('Invalid active project marker')
        const value = JSON.parse(await fs.readFile(file, 'utf8'))
        if (value.path !== projectIdentity(real) || value.pid !== pid)
          throw new Error('Invalid active project marker')
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    return false
  }
  clearSync(): void {
    this.generation++
    this.activeReal = null
    if (this.current) {
      try {
        unlinkSync(this.current)
      } catch {
        /* 退出时尽力清理；异常退出由进程存活判断兜底。 */
      }
      this.current = null
    }
  }
}
