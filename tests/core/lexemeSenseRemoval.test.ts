import { describe, expect, it } from 'vitest'
import { createLexeme, createProject, createSense } from '$lib/core/factory'
import { removeLexemeSense, reorderLexemeSenses, restoreLexemeSense } from '$lib/core/recordOrder'
import {
  parseProject,
  projectFromFolder,
  projectToFolder,
  serializeProject
} from '$lib/core/serialize'

function fixture() {
  const project = createProject({
    name: 'Sense removal QA',
    template: 'blank',
    uiLocale: 'en',
    appVersion: '1.1.4'
  })
  const word = createLexeme(project.languages[0].id, 'sample')
  word.senses[0].definition.en = 'A populated final sense'
  word.senses[0].examples = ['example-id']
  project.lexemes.push(word)
  return { project, word }
}

describe('individual sense removal', () => {
  it('deletes the final populated sense and roundtrips a genuine empty list', () => {
    const { project, word } = fixture()
    expect(removeLexemeSense(project, word, word.senses[0].id)).not.toBeNull()
    expect(word.senses).toEqual([])
    for (const restored of [
      parseProject(serializeProject(project)),
      projectFromFolder(projectToFolder(project))
    ]) {
      expect(restored.lexemes[0].senses).toEqual([])
    }
    word.senses.push(createSense())
    expect(word.senses).toHaveLength(1)
  })
  it('also deletes the final blank sense', () => {
    const { project, word } = fixture()
    word.senses = [createSense()]
    expect(removeLexemeSense(project, word, word.senses[0].id)).not.toBeNull()
    expect(word.senses).toEqual([])
  })
  it('targets the stable ID after reordering and restores all fields without replacing other edits', () => {
    const { project, word } = fixture()
    const original = word.senses[0],
      second = createSense(),
      third = createSense()
    word.senses.push(second, third)
    reorderLexemeSenses(project, word.id, 0, 2)
    const removed = removeLexemeSense(project, word, original.id)!
    expect(word.senses).toEqual([second, third])
    second.definition.en = 'A later edit'
    expect(restoreLexemeSense(project, removed)).toBe(true)
    expect(word.senses).toEqual([second, third, original])
    expect(word.senses[2].examples).toEqual(['example-id'])
    expect(word.senses[0].definition.en).toBe('A later edit')
    expect(restoreLexemeSense(project, removed)).toBe(false)
  })
  it('restores the sole sense alongside newly added senses', () => {
    const { project, word } = fixture()
    const original = word.senses[0],
      removed = removeLexemeSense(project, word, original.id)!
    const added = createSense()
    word.senses.push(added)
    expect(restoreLexemeSense(project, removed)).toBe(true)
    expect(word.senses).toEqual([original, added])
  })
  it('rejects readonly, stale owners, missing IDs and stale undo', () => {
    const { project, word } = fixture()
    expect(removeLexemeSense(project, word, 'missing')).toBeNull()
    expect(removeLexemeSense(project, { ...word }, word.senses[0].id)).toBeNull()
    project.meta.readOnly = true
    expect(removeLexemeSense(project, word, word.senses[0].id)).toBeNull()
    project.meta.readOnly = false
    const removed = removeLexemeSense(project, word, word.senses[0].id)!
    project.meta.readOnly = true
    expect(restoreLexemeSense(project, removed)).toBe(false)
    project.meta.readOnly = false
    project.lexemes = [{ ...word }]
    expect(restoreLexemeSense(project, removed)).toBe(false)
  })
})
