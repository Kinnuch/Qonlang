import { describe, it, expect, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { projectSaveDialogPath } from '../../src/main/project-save-location'

const directories: string[] = []
async function fixture() {
  const root = await fs.mkdtemp(join(tmpdir(), 'qonlang-save-start-'))
  directories.push(root)
  const preset = join(root, '我的项目'),
    current = join(root, 'Current'),
    documents = join(root, 'Documents')
  await Promise.all([preset, current, documents].map((dir) => fs.mkdir(dir)))
  return { root, preset, current, documents }
}
afterEach(async () => {
  for (const dir of directories.splice(0))
    if (basename(dir).startsWith('qonlang-save-start-'))
      await fs.rm(dir, { recursive: true, force: true })
})
describe('project save dialog initial folder', () => {
  it('uses the local preference for new files and current project for Save As', async () => {
    const { preset, current, documents } = await fixture()
    expect(await projectSaveDialogPath('My.laim.json', null, preset, documents)).toBe(
      join(preset, 'My.laim.json')
    )
    expect(
      await projectSaveDialogPath(
        'Next.laim.json',
        join(current, 'Prev.laim.json'),
        preset,
        documents
      )
    ).toBe(join(current, 'Next.laim.json'))
  })
  it('falls back for a missing share or non-folder and restricts suggestions to a file name', async () => {
    const { root, preset, documents } = await fixture()
    expect(
      await projectSaveDialogPath('sub/New.json', join(root, 'gone', 'old.json'), preset, documents)
    ).toBe(join(preset, 'New.json'))
    const file = join(root, 'regular')
    await fs.writeFile(file, 'x')
    expect(await projectSaveDialogPath('New.json', null, file, documents)).toBe(
      join(documents, 'New.json')
    )
    expect(await projectSaveDialogPath('..', null, undefined, documents)).toBe(
      join(documents, 'Qonlang.laim.json')
    )
  })
})
