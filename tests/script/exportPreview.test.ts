import { describe, expect, it } from 'vitest'
import { scriptPreviewParts } from '$lib/script/exportPreview'
import { toLeipzig, type Interlinear } from '$lib/engine/gloss'

describe('莱比锡预览保留真实文本', () => {
  it('两套字体共用码位时按 scriptId 分开，原文/gloss 的空格与额外行不变', () => {
    const il: Interlinear = {
      scripts: [
        { scriptId: 'first', name: 'One', text: 'fi\ue000' },
        { scriptId: 'second', name: 'Two', text: 'fi\ue000' }
      ],
      words: [{ surface: 'word', morphs: 'a-b', gloss: 'ROOT-NOM', resolved: true }],
      extra: [{ label: 'Source', text: 'Literal <text>' }],
      translation: 'one\ntranslation'
    }
    const text = toLeipzig(il),
      parts = scriptPreviewParts(text, il.scripts)
    expect(parts.scripts.map((row) => row.scriptId)).toEqual(['first', 'second'])
    expect(parts.scripts.map((row) => row.text + '\n').join('') + parts.tail).toBe(text)
    expect(parts.tail).toContain('a-b\nROOT-NOM')
  })
  it('没有文字、被隐藏的文字和其他格式均不猜测或改写内容', () => {
    const rows = [{ scriptId: 'script', name: 'One', text: 'glyphs' }]
    expect(scriptPreviewParts('raw\ntext', rows)).toEqual({ scripts: [], tail: 'raw\ntext' })
    expect(scriptPreviewParts('glyphs\nraw\ntext', [])).toEqual({
      scripts: [],
      tail: 'glyphs\nraw\ntext'
    })
  })
})
