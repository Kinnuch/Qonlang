import { ruleTrialSteps, type ChainTrialReply } from './chainTrials'
import type { RuleProgram } from './parse'

self.onmessage = (event: MessageEvent<RuleProgram>): void => {
  const send = (value: ChainTrialReply): void => self.postMessage(value)
  for (const sample of ruleTrialSteps(event.data)) if (sample) send({ kind: 'sample', sample })
  send({ kind: 'done' })
}
