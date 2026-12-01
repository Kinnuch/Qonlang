import { describe, expect, it } from 'vitest'
import type { PartOfSpeech } from '$lib/core/model'
import { evolutionPosOptions } from '$lib/core/evolutionPos'

describe('evolution POS filter labels', () => {
  it('shows the real localized name for old empty-abbreviation records and retains filter IDs', () => {
    const part: PartOfSpeech = { id: 'old', name: {}, abbr: '', paradigmId: null }
    part.id = '68afd435-2319-4b26-afbb-8252f033a1f1'
    part.name = { zh: '旧项目名词', en: 'Legacy noun' }
    part.abbr = ''
    expect(evolutionPosOptions([part], ['zh', 'en'], 'Unnamed')).toEqual([
      { id: part.id, label: '旧项目名词' }
    ])
    expect(evolutionPosOptions([part], ['en', 'zh'], 'Unnamed')).toEqual([
      { id: part.id, label: 'Legacy noun' }
    ])
  })
  it('prefers names to abbreviations and uses other stored languages, then abbreviation, then a localized fallback', () => {
    const part: PartOfSpeech = { id: 'old', name: {}, abbr: '', paradigmId: null }
    part.name = { fr: 'Nom' }
    part.abbr = 'n.'
    expect(evolutionPosOptions([part], ['ja'], 'Unnamed')[0].label).toBe('Nom')
    part.name = {}
    expect(evolutionPosOptions([part], ['ja'], 'Unnamed')[0].label).toBe('n.')
    part.abbr = ''
    expect(evolutionPosOptions([part], ['ja'], 'Unnamed')[0].label).toBe('Unnamed')
  })
})
