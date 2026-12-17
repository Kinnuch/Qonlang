import type { ProjectRecordKind } from '$lib/core/projectFolders'

/** 仅在同一窗口从检视器拖出单条记录期间接管主区。目录树与路径栏仍按原来的逻辑移动。 */
export function directoryOpenDrag(
  source: HTMLElement,
  kind: ProjectRecordKind,
  mime: string,
  payload: string,
  hint: string,
  open: () => void
): () => void {
  const target = source.ownerDocument.querySelector<HTMLElement>(
    '[data-directory-open-target="' + kind + '"]'
  )
  if (!target) return () => {}
  const controller = new AbortController()
  const capture = { capture: true, signal: controller.signal }
  const leave = (): void => {
    delete target.dataset.directoryOpening
  }
  const end = (): void => {
    leave()
    controller.abort()
  }
  // 优先于可视化编辑器、文本框和记录排序控件，避免放下时插入内容或误改顺序。
  const accept = (event: DragEvent): void => {
    if (!event.dataTransfer?.types.includes(mime)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'link'
    if (!target.dataset.directoryOpening) target.dataset.directoryOpening = hint
  }
  target.addEventListener('dragenter', accept, capture)
  target.addEventListener('dragover', accept, capture)
  target.addEventListener(
    'dragleave',
    (event) => {
      if (!(event.relatedTarget instanceof Node) || !target.contains(event.relatedTarget)) leave()
    },
    capture
  )
  target.addEventListener(
    'drop',
    (event) => {
      if (!event.dataTransfer?.types.includes(mime)) return
      event.preventDefault()
      event.stopPropagation()
      end()
      if (source.isConnected && target.isConnected && event.dataTransfer.getData(mime) === payload)
        open()
    },
    capture
  )
  // 落在目录树后源行可能先被移除，此时 dragend 不一定能冒泡到文档。
  source.addEventListener('dragend', end, capture)
  source.ownerDocument.addEventListener('dragstart', end, capture)
  return end
}
