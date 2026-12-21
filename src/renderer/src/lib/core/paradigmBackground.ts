import type { Project } from './model'
import type { BatchResult, JobReply, JobMessage, ParadigmJob, RecordsMessage } from './paradigmJob'

import { usesLocalGenerator } from '$lib/engine/morph'
import { paradigmJobSteps } from './paradigmJob'

/** 分片发送当前编辑版本。语料和字体以外的无关资料无需进入构形引擎。 */
export async function computeParadigm(
  project: Project,
  job: ParadigmJob,
  serialize: (v: unknown) => string,
  signal: AbortSignal,
  progress: (done: number) => void
): Promise<BatchResult> {
  signal.throwIfAborted()
  if (job.kind !== 'evolve' && usesLocalGenerator(project)) {
    const steps = paradigmJobSteps(project, job)
    let started = performance.now()
    for (let next = steps.next(); ; next = steps.next()) {
      signal.throwIfAborted()
      if (next.done) return next.value
      if (performance.now() - started >= 10) {
        progress(next.value)
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        started = performance.now()
      }
    }
  }
  const worker = new Worker(new URL('./paradigmWorker.ts', import.meta.url), { type: 'module' })
  let finished = false
  const send = (msg: JobMessage): void => worker.postMessage(msg)
  let rejectResult!: (error: Error) => void
  const result = new Promise<BatchResult>((resolve, reject) => {
    rejectResult = reject
    worker.onmessage = (event: MessageEvent<JobReply>) => {
      const reply = event.data
      if (reply.type === 'progress') progress(reply.done)
      else if (reply.type === 'result') resolve(reply.value)
      else reject(new Error(reply.message))
    }
    worker.onerror = (event) => {
      event.preventDefault()
      reject(new Error(event.message))
    }
    worker.onmessageerror = () => reject(new Error('Unable to read worker result'))
  })
  const abort = (): void => rejectResult(new DOMException('Aborted', 'AbortError'))
  signal.addEventListener('abort', abort, { once: true })
  async function prepare(): Promise<void> {
    // 只读计算用的工程；检查包括字形转写值，但无需带入字体或手绘路径。
    const languages = project.languages.map((lang) => ({
      ...lang,
      scripts:
        job.kind === 'report'
          ? lang.scripts.map((s) => ({
              id: s.id,
              name: s.name,
              glyphs: s.glyphs.map((g) => ({ char: g.char, value: g.value }))
            }))
          : []
    }))
    send({
      type: 'init',
      json: serialize({
        schemaVersion: project.schemaVersion,
        meta: project.meta,
        settings: project.settings,
        languages,
        ruleSets: project.ruleSets,
        categories: project.categories,
        posList: project.posList,
        paradigms: project.paradigms,
        morphemes: project.morphemes,
        morphemeSlots: project.morphemeSlots,
        abbreviations: project.abbreviations,
        lexemes: [],
        sentences: []
      })
    })
    const ids = new Set(job.kind === 'derive' ? job.ids : [])
    async function records(field: RecordsMessage['field']): Promise<void> {
      let chunk: string[] = []
      let start = performance.now()
      for (const record of project[field]) {
        signal.throwIfAborted()
        if (finished) return
        // 推导其余词仅为@词条查询提供词头；不传数万格无关的历史推导轨迹。
        const value =
          job.kind === 'derive' && field === 'lexemes' && 'lemma' in record && !ids.has(record.id)
            ? { id: record.id, languageId: record.languageId, lemma: record.lemma }
            : record
        if (job.kind === 'evolve' && 'lemma' in record) {
          chunk.push(
            serialize({
              id: record.id,
              lemma: record.lemma,
              languageId: record.languageId,
              stems: record.stems,
              posId: record.posId,
              stress: record.stress,
              senses: record.senses.map((s) => ({ posId: s.posId })),
              etymology: { sources: record.etymology.sources },
              alternativeEtymologies: record.alternativeEtymologies?.map(({ sources }) => ({
                sources
              }))
            })
          )
        } else chunk.push(serialize(value))
        if (performance.now() - start >= 12) {
          send({ type: 'records', field, json: chunk })
          chunk = []
          await new Promise((resolve) => setTimeout(resolve, 0))
          start = performance.now()
        }
      }
      if (chunk.length && !finished) send({ type: 'records', field, json: chunk })
    }
    await records('lexemes')
    if (job.kind === 'report') await records('sentences')
    signal.throwIfAborted()
    if (!finished) send({ type: 'run', job })
  }
  try {
    void prepare().catch(rejectResult)
    return await result
  } finally {
    finished = true
    signal.removeEventListener('abort', abort)
    worker.terminate()
  }
}
