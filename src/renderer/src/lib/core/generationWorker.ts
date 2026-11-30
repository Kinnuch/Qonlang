import { runGenerationJob } from './generationJob'

self.onmessage = (event: MessageEvent<{ json: string }>): void => {
  self.postMessage(runGenerationJob(event.data.json))
}
