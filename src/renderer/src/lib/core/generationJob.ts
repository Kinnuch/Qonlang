import {
  generateCandidatesFromInput,
  type GenerationInput,
  type GeneratedCandidate
} from './wordGeneration'

export type GenerationReply =
  { kind: 'result'; candidates: GeneratedCandidate[]; computeMs: number } | { kind: 'error' }
/** 线程只处理本机序列化输入，不执行网络或写入项目。错误不带工程/规则原文回传。 */
export function runGenerationJob(json: string): GenerationReply {
  try {
    const started = performance.now()
    const candidates = generateCandidatesFromInput(JSON.parse(json) as GenerationInput)
    return { kind: 'result', candidates, computeMs: performance.now() - started }
  } catch {
    return { kind: 'error' }
  }
}
