import type { McpToolDef } from './tools'
import { corpusTools } from './workflowCorpus'
import { lexiconWorkflowTools } from './workflowLexicon'
import { documentWorkflowTools } from './workflowDocuments'

export function workflowTools(): McpToolDef[] {
  return [...corpusTools(), ...lexiconWorkflowTools(), ...documentWorkflowTools()]
}
