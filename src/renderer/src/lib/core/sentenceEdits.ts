import type { Project, Sentence } from './model'

interface SentenceEdits {
  input: Map<Sentence, () => void>
  running: Set<Promise<void>>
}

// 项目可切换，分离窗口也有自己的工程对象。旧工程的任务不拦住新工程的保存。
const byProject = new WeakMap<Project, SentenceEdits>()

function editsFor(project: Project): SentenceEdits {
  let edits = byProject.get(project)
  if (!edits) {
    edits = { input: new Map(), running: new Set() }
    byProject.set(project, edits)
  }
  return edits
}

/** 保持当前的失焦分析行为；在输入框里直接按保存也要提交最新原文。 */
export function deferSentenceEdit(project: Project, sentence: Sentence, commit: () => void): void {
  editsFor(project).input.set(sentence, commit)
}

export function discardSentenceEdit(project: Project, sentence: Sentence): void {
  byProject.get(project)?.input.delete(sentence)
}

/** 切换例句或离开模块可能直接卸载原文框，不一定产生原生 change。 */
export function commitSentenceEdit(project: Project, sentence: Sentence): void {
  const edits = byProject.get(project)
  const commit = edits?.input.get(sentence)
  if (!edits || !commit) return
  edits.input.delete(sentence)
  if (project.sentences.includes(sentence)) commit()
}

export function trackSentenceAnalysis(
  project: Project,
  sentence: Sentence,
  run: () => Promise<void>
): Promise<void> {
  const edits = editsFor(project)
  edits.input.delete(sentence)
  const task = run()
  edits.running.add(task)
  const done = (): void => {
    edits.running.delete(task)
  }
  void task.then(done, done)
  return task
}

/** 保存前等待派生结果写回模型，包括因词库修订而重新发起的分析。 */
export function flushSentenceEdits(project: Project | null): Promise<void> | undefined {
  if (!project) return
  const edits = byProject.get(project)
  if (!edits || !(edits.input.size || edits.running.size)) return
  return (async () => {
    while (edits.input.size || edits.running.size) {
      for (const sentence of edits.input.keys()) commitSentenceEdit(project, sentence)
      if (edits.running.size) await Promise.allSettled([...edits.running])
    }
  })()
}
