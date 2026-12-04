import type { Project } from './model'
import { runParadigmJob, type JobMessage, type JobReply } from './paradigmJob'
let project: Project
const send = (reply: JobReply): void => self.postMessage(reply)
self.onmessage = (event: MessageEvent<JobMessage>): void => {
  try {
    const data = event.data
    if (data.type === 'init') project = JSON.parse(data.json)
    else if (data.type === 'records') {
      for (const json of data.json) project[data.field].push(JSON.parse(json))
    } else {
      let last = -Infinity
      const value = runParadigmJob(project, data.job, (done) => {
        if (performance.now() - last < 35) return
        last = performance.now()
        send({ type: 'progress', done })
      })
      send({ type: 'result', value })
    }
  } catch (error) {
    send({ type: 'error', message: String(error) })
  }
}
