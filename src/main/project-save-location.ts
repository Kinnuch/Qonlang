import { promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'

/** 当前文件的目录优先；已移除的设备或目录回落到下一个可用位置。 */
export async function projectSaveDialogPath(
  name: string,
  source: string | null,
  preferred: string | undefined,
  documents: string
): Promise<string> {
  const filename = basename(name)
  const leaf = !filename || filename === '..' || filename === '.' ? 'Qonlang.laim.json' : filename
  for (const path of [source && isAbsolute(source) ? dirname(source) : null, preferred]) {
    if (
      typeof path === 'string' &&
      path &&
      isAbsolute(path) &&
      (await fs.stat(path).catch(() => null))?.isDirectory()
    ) {
      return join(path, leaf)
    }
  }
  return join(documents, leaf)
}
