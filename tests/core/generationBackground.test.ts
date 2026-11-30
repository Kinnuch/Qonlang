import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { generateInBackground, type GenerationWorkerPort } from '$lib/core/generationBackground'
import {
  generationInput,
  generateCandidates,
  generateCandidatesFromInput
} from '$lib/core/wordGeneration'
import { runGenerationJob, type GenerationReply } from '$lib/core/generationJob'
import { parseProject } from '$lib/core/serialize'
import { createLexeme } from '$lib/core/factory'

class FakeWorker implements GenerationWorkerPort {
  onmessage: Worker['onmessage'] = null
  onerror: Worker['onerror'] = null
  onmessageerror: Worker['onmessageerror'] = null
  postMessage = vi.fn()
  terminate = vi.fn()
  reply(message: GenerationReply): void {
    this.onmessage?.call(this as unknown as Worker, new MessageEvent('message', { data: message }))
  }
  fail(): void {
    this.onerror?.call(
      this as unknown as Worker,
      { preventDefault: vi.fn() } as unknown as ErrorEvent
    )
  }
}
const response: GenerationReply = {
  kind: 'result',
  candidates: [{ ipa: 'pa', spelt: 'pa', like: [] }],
  computeMs: 20
}
afterEach(() => vi.useRealTimers())
describe('cancelable generation worker lifecycle', () => {
  it('can cancel before creating a worker', async () => {
    vi.useFakeTimers()
    const make = vi.fn(() => new FakeWorker()),
      task = generateInBackground('{}', make)
    task.cancel()
    await expect(task.result).resolves.toBeNull()
    await vi.runAllTimersAsync()
    expect(make).not.toHaveBeenCalled()
  })
  it('terminates active computation and ignores a late queued result', async () => {
    vi.useFakeTimers()
    const worker = new FakeWorker(),
      task = generateInBackground('{}', () => worker)
    await vi.advanceTimersByTimeAsync(0)
    const late = worker.onmessage
    task.cancel()
    late?.call(worker as unknown as Worker, new MessageEvent('message', { data: response }))
    await expect(task.result).resolves.toBeNull()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })
  it('returns one result, detaches handlers and clears the timeout', async () => {
    vi.useFakeTimers()
    const worker = new FakeWorker(),
      task = generateInBackground('input', () => worker)
    await vi.advanceTimersByTimeAsync(0)
    expect(worker.postMessage).toHaveBeenCalledWith({ json: 'input' })
    worker.reply(response)
    await expect(task.result).resolves.toEqual(response)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(worker.onmessage).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['constructor', 'post', 'load', 'message', 'timeout'] as const)(
    'recovers from %s failure without synchronous generation fallback',
    async (kind) => {
      vi.useFakeTimers()
      const worker = new FakeWorker()
      if (kind === 'post')
        worker.postMessage.mockImplementation(() => {
          throw Error('private rule text')
        })
      const task = generateInBackground(
        '{}',
        () => {
          if (kind === 'constructor') throw Error('private rule text')
          return worker
        },
        50
      )
      const rejected = expect(task.result).rejects.toThrow('generation-worker')
      await vi.advanceTimersByTimeAsync(0)
      if (kind === 'load') worker.fail()
      if (kind === 'message')
        worker.onmessageerror?.call(worker as unknown as Worker, new MessageEvent('messageerror'))
      if (kind === 'timeout') await vi.advanceTimersByTimeAsync(50)
      await rejected
      const retry = new FakeWorker(),
        next = generateInBackground('{}', () => retry)
      await vi.advanceTimersByTimeAsync(0)
      retry.reply(response)
      await expect(next.result).resolves.toEqual(response)
    }
  )
  it('does not let a canceled request satisfy a newer request', async () => {
    vi.useFakeTimers()
    const a = new FakeWorker(),
      b = new FakeWorker(),
      old = generateInBackground('{}', () => a)
    await vi.advanceTimersByTimeAsync(0)
    const late = a.onmessage
    old.cancel()
    const next = generateInBackground('{}', () => b)
    await vi.advanceTimersByTimeAsync(0)
    late?.call(a as unknown as Worker, new MessageEvent('message', { data: response }))
    b.reply({ ...response, computeMs: 99 })
    await expect(old.result).resolves.toBeNull()
    await expect(next.result).resolves.toMatchObject({ computeMs: 99 })
  })
})

const hashes = [
  ['Aelith', 'ipa', false, '4dd370467e5f2b1fdb1be07564b07f306ac936ac2485f4fcc5f076cbde31a618'],
  ['Aelith', 'ipa', true, '02d656996038495efe05fd39ca815ab02015e1783ad04ccabc8728188c0d3857'],
  ['Aelith', 'spelling', false, '1be8ffcb3b6ae2a86f3ae65ce844de98dcd5b49f6c1c2c18edfd37dc0ed25c50'],
  ['Aelith', 'spelling', true, '098a1e0f4194c0c703d97dfe1b6a9bf64ccbbc6da8efe844fbff7eeb6292cb89'],
  ['Tsahun', 'ipa', false, '1e33c816fc026b27738e0d00279a7fc0d58708f5382a82791a3984aab10caf26'],
  ['Tsahun', 'ipa', true, 'fc5c04fb6a2a5bb915a1b153235298b3690556e97d5d583d0f64644fea9d3635'],
  ['Tsahun', 'spelling', false, 'a1267ee7dc0cc6ad378a84f72a6a80d6f05b0a061c18533af2bd609095817470'],
  ['Tsahun', 'spelling', true, '1b76c5030308a3441286800a0b3003dc6bb27d1e152d971e3ff84fe04c157a6a']
] as const
describe('generation snapshot and algorithm parity', () => {
  it.each(hashes)(
    'preserves %s %s learn=%s candidates and order',
    (name, notation, learn, hash) => {
      const project = parseProject(
          readFileSync(join(__dirname, '../../examples', name + '.laim.json'), 'utf8')
        ),
        lang = project.languages.find((l) => l.name === name)!
      lang.phonotactics.notation = notation
      const options = { count: 50, minSyllables: 1, maxSyllables: 3, learn, seed: 917 },
        before = JSON.stringify(project),
        input = generationInput(project, lang, options),
        reply = runGenerationJob(JSON.stringify(input))
      expect(reply.kind).toBe('result')
      if (reply.kind !== 'result') throw Error('job failed')
      expect(createHash('sha256').update(JSON.stringify(reply.candidates)).digest('hex')).toBe(hash)
      expect(generateCandidatesFromInput(structuredClone(input))).toEqual(reply.candidates)
      expect(generateCandidates(project, lang, options)).toEqual(reply.candidates)
      expect(JSON.stringify(project)).toBe(before)
    }
  )
  it('omits unrelated languages and large user content while retaining irregular IPA', () => {
    const project = parseProject(
        readFileSync(join(__dirname, '../../examples/Aelith.laim.json'), 'utf8')
      ),
      lang = project.languages.find((l) => l.name === 'Aelith')!,
      word = createLexeme(lang.id, 'qa-irregular')
    word.pronunciations[lang.orthographies[0].id] = { ipa: 'qa-readout', irregular: true }
    word.notes = 'DO_NOT_COPY_NOTES'
    word.images = [{ id: 'img', dataUrl: 'DO_NOT_COPY_IMAGE', caption: '' }]
    word.senses[0].definition.en = 'DO_NOT_COPY_DEFINITION'
    project.lexemes.push(word)
    lang.notes = 'DO_NOT_COPY_LANGUAGE_NOTES'
    lang.phonemes[0].notes = 'DO_NOT_COPY_PHONEME_NOTES'
    const other = createLexeme('other-language', 'DO_NOT_COPY_OTHER_LANGUAGE')
    project.lexemes.push(other)
    const input = generationInput(project, lang, {
        count: 2,
        minSyllables: 1,
        maxSyllables: 2,
        learn: true,
        seed: 5
      }),
      json = JSON.stringify(input)
    expect(json).not.toContain('DO_NOT_COPY')
    expect(input.entries.find((e) => e.lemma === 'qa-irregular')?.pronunciation).toEqual({
      ipa: 'qa-readout',
      irregular: true
    })
    expect(input.language.scripts).toEqual([])
    expect(input.language.notes).toBe('')
  })
  it('returns only a generic error for invalid job data', () => {
    expect(runGenerationJob('{private source')).toEqual({ kind: 'error' })
  })
})
