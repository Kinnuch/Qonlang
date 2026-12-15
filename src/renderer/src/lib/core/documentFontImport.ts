import type { DocumentBatch } from './documentImport'
import type { DocFont, Id } from './model'
import { documentFontReferences } from './documentFontReferences'

function sameVariant(a: DocFont, b: DocFont): boolean {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic
}
function groupFonts(fonts: readonly DocFont[]): Map<string, DocFont[]> {
  const result = new Map<string, DocFont[]>()
  for (const font of fonts) {
    const key = font.family.toLowerCase()
    const list = result.get(key) ?? []
    if (!list.some((item) => sameVariant(item, font))) list.push(font)
    result.set(key, list)
  }
  return result
}

/** 在显示导入样例之前统一分配字族。冲突时整族改名，不能让同一页的正体、粗体和斜体来自不同工程。 */
export function prepareDocumentFonts(
  batch: DocumentBatch,
  existing: readonly DocFont[] = []
): DocumentBatch {
  if (!batch.fontsByPage.size) return batch
  const occupied = groupFonts(existing)
  const reserved = new Set<string>()
  for (const fonts of batch.fontsByPage.values())
    for (const face of fonts) reserved.add(face.family.toLowerCase())
  const fontsByPage = new Map<Id, DocFont[]>()
  const docs = batch.docs.map((doc) => {
    const incoming = batch.fontsByPage.get(doc.id)
    if (!incoming?.length) return doc
    const { families } = documentFontReferences(doc)
    const rename = new Map<string, string>()
    const selected: DocFont[] = []
    for (const [key, group] of groupFonts(incoming)) {
      if (!families.has(key)) continue
      let family = group[0].family
      let suffix = 1
      while (true) {
        const candidate = family.toLowerCase()
        const held = occupied.get(candidate)
        // 只复用完整匹配的字体，不给工程里同名但不完整的字族偷偷增加字重。
        if (
          held &&
          group.every((face) =>
            held.some((item) => sameVariant(item, face) && item.source === face.source)
          )
        ) {
          family = held[0].family
          selected.push(...group.map((face) => held.find((item) => sameVariant(item, face))!))
          break
        }
        if (!held && (candidate === key || !reserved.has(candidate))) {
          const assigned = group.map((face) =>
            face.family === family ? face : { ...face, family }
          )
          occupied.set(candidate, assigned)
          selected.push(...assigned)
          break
        }
        family = group[0].family + '-' + ++suffix
      }
      if (family.toLowerCase() !== key) rename.set(key, family)
    }
    if (selected.length) fontsByPage.set(doc.id, selected)
    if (!rename.size) return doc
    const { css, markdown } = documentFontReferences(doc, rename)
    return { ...doc, css, markdown }
  })
  return { ...batch, docs, fontsByPage }
}
