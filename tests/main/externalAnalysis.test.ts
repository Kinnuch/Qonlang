import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ExternalAnalysisClient } from '../../src/main/external-analysis'
import { validEndpoint } from '../../src/shared/external-analysis'
import { requestExternalAnalysis } from '$lib/engine/gloss/external'
import type { Token } from '$lib/core/model'

it('checks the destination before saving an endpoint', () => {
  expect(validEndpoint('https://provider.example/v1/chat/completions')).toBe(true)
  expect(validEndpoint('http://provider.example/v1')).toBe(false)
  expect(validEndpoint('https://user:secret@provider.example/v1')).toBe(false)
  expect(validEndpoint('http://127.0.0.1:8200/v1/chat/completions')).toBe(true)
})
it('uses a loopback endpoint, redacts keys and falls back on timeout, invalid content or cancellation', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'qon-external-'))
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString()
  }
  const client = new ExternalAnalysisClient(folder, storage, 1000)
  const input: Token[] = [{ surface: 'mat', analyses: [], chosen: 0, confirmed: false }]
  const requests: { authorization?: string; body: string }[] = []
  let mode = 'ok'
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      requests.push({ authorization: req.headers.authorization, body })
      if (mode === 'wait') return
      const answer = {
        words: [
          {
            surface: 'mat',
            head: 0,
            pos: 'V',
            relation: 'root',
            morphs: [
              { form: 'ma', gloss: 'DO' },
              { form: 't', gloss: 'PST' }
            ]
          }
        ]
      }
      res.end(
        JSON.stringify({
          choices: [{ message: { content: mode === 'bad' ? 'wrong' : JSON.stringify(answer) } }]
        })
      )
    })
  })
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('server')
    const endpoint = 'http://127.0.0.1:' + address.port + '/v1/chat/completions'
    const settings = { enabled: true, weight: 80, model: 'test', endpoint }
    expect((await client.read()).enabled).toBe(false)
    const call = (controller = new AbortController()) =>
      requestExternalAnalysis(client, 'mat', input, controller.signal)
    expect((await call()).status).toBe('off')
    await client.save({ ...settings, key: 'sample-key' })
    expect(JSON.stringify(await client.read())).not.toContain('sample-key')
    expect(await readFile(join(folder, 'external-analysis.json'), 'utf8')).not.toContain(
      'sample-key'
    )
    const result = await call()
    expect(result.status).toBe('ok')
    expect(result.tokens[0].syntax?.pos).toBe('V')
    expect(result.tokens[0].analyses[0].morphs).toHaveLength(2)
    expect(requests[0].authorization).toBe('Bearer sample-key')
    expect(JSON.parse(requests[0].body).model).toBe('test')
    await client.save({ ...settings, weight: 0 })
    expect((await call()).status).toBe('off')
    expect(requests).toHaveLength(1)
    await client.save({ ...settings, endpoint: endpoint + '/another' })
    expect((await client.read()).hasKey).toBe(false)
    mode = 'bad'
    expect(await call()).toEqual({ status: 'failed', tokens: input })
    expect(requests[1].authorization).toBeUndefined()
    mode = 'wait'
    const controller = new AbortController()
    const task = call(controller)
    setTimeout(() => controller.abort(), 40)
    expect((await task).status).toBe('cancelled')
    expect(await call()).toEqual({ status: 'failed', tokens: input })
  } finally {
    server.closeAllConnections()
    server.close()
    await rm(folder, { recursive: true, force: true })
  }
})
