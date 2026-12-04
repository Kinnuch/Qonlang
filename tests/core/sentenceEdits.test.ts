import { describe, expect, it } from 'vitest'
import type { Project, Sentence } from '$lib/core/model'
import {
  deferSentenceEdit,
  flushSentenceEdits,
  trackSentenceAnalysis
} from '$lib/core/sentenceEdits'

function fixture() {
  const sentence = { text: 'word', tokens: [] } as unknown as Sentence
  const project = { sentences: [sentence] } as Project
  return { project, sentence }
}

describe('saving a sentence under asynchronous analysis', () => {
  it('commits the current input once and waits for its replacement analysis before writing', async () => {
    const { project, sentence } = fixture()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let value = 'old'
    let commits = 0
    deferSentenceEdit(project, sentence, () => {
      commits++
      void trackSentenceAnalysis(project, sentence, async () => {
        await Promise.resolve()
        void trackSentenceAnalysis(project, sentence, async () => {
          await gate
          value = 'current'
        })
      })
    })
    const saved = flushSentenceEdits(project)!.then(() => value)
    await Promise.resolve()
    expect(commits).toBe(1)
    expect(value).toBe('old')
    release()
    expect(await saved).toBe('current')
    expect(flushSentenceEdits(project)).toBeUndefined()
  })
  it('a blur already submitted is not started twice; another project or removed sentence is independent', async () => {
    const { project, sentence } = fixture()
    let calls = 0
    deferSentenceEdit(project, sentence, () => {
      calls++
    })
    void trackSentenceAnalysis(project, sentence, async () => {
      calls++
    })
    expect(flushSentenceEdits(fixture().project)).toBeUndefined()
    await flushSentenceEdits(project)
    expect(calls).toBe(1)
    deferSentenceEdit(project, sentence, () => {
      calls++
    })
    project.sentences = []
    await flushSentenceEdits(project)
    expect(calls).toBe(1)
  })
})
