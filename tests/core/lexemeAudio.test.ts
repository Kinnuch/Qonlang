import { describe, expect, it, vi } from 'vitest'
import { createProject, createLexeme } from '$lib/core/factory'
import {
  parseProject,
  projectFromFolder,
  projectToFolder,
  serializeProject
} from '$lib/core/serialize'
import { isLexemeRecording, recordingMime, isLexemeAudioSource } from '$lib/core/lexemeAudio'
import { BUILTIN_PLUGINS } from '$lib/plugins/builtin'
import { mcpTools, type McpContext } from '$lib/mcp/tools'
import { buildReview } from '$lib/mcp/review'
import { fieldLabel } from '$lib/mcp/confirmationLabels'
import zh from '$lib/i18n/zh'

const recording = { name: 'voice.wav', dataUrl: 'data:audio/wav;base64,UklGRgAAAABXQVZF' }
function fixture() {
  const p = createProject({ name: 'Voice', template: 'blank', uiLocale: 'zh', appVersion: 'test' })
  const word = createLexeme(p.languages[0].id, 'test')
  p.lexemes.push(word)
  const edit = vi.fn((fn: Parameters<McpContext['edit']>[0]) => fn(p))
  const ctx: McpContext = { project: () => p, edit, currentLanguageId: () => p.languages[0].id }
  const tools = mcpTools()
  const call = (name: string, args: Record<string, unknown>): Record<string, unknown> =>
    tools.find((x) => x.name === name)!.run(args, ctx) as Record<string, unknown>
  return { p, word, call, edit }
}
describe('发声支持', () => {
  it('作为默认不创建导航页的内嵌插件提供，旧工程无录音时无需迁移', () => {
    const { p } = fixture()
    expect(BUILTIN_PLUGINS.find((b) => b.id === 'voice-support')).toMatchObject({
      nameKey: 'voiceSupport.title'
    })
    expect(BUILTIN_PLUGINS.find((b) => b.id === 'voice-support')).not.toHaveProperty('section')
    expect(parseProject(serializeProject(p)).lexemes[0]).not.toHaveProperty('recording')
  })
  it('按扩展名指定音频类型，拒绝外部来源和非音频', () => {
    for (const ext of ['wav', 'mp3', 'OGG', 'FLAC', 'webm', 'opus', 'm4a']) {
      const mime = recordingMime('filename.' + ext)
      expect(mime?.startsWith('audio/')).toBe(true)
      expect(
        isLexemeRecording({ name: 'a.' + ext, dataUrl: 'data:' + mime + ';base64,YQ==' })
      ).toBe(true)
    }
    expect(recordingMime('voice.mp3.exe')).toBeUndefined()
    for (const url of [
      '',
      'https://example.com/a.wav',
      'file:///a.wav',
      'data:text/html;base64,YQ==',
      'data:audio/wav;base64,',
      'data:audio/mpeg;base64,***',
      'data:audio/wav;base64,YQ=',
      'data:image/png;base64,YQ=='
    ]) {
      expect(isLexemeAudioSource(url)).toBe(false)
    }
  })
  it('两种存档都保留录音，不加载工程带入的外部资源', () => {
    const { p, word } = fixture()
    word.recording = recording
    for (const x of [parseProject(serializeProject(p)), projectFromFolder(projectToFolder(p))])
      expect(x.lexemes[0].recording).toEqual(recording)
    word.recording = { name: 'external', dataUrl: 'https://example.com/a.wav' }
    expect(parseProject(serializeProject(p)).lexemes[0].recording).toBeUndefined()
  })
  it('MCP 音频写入与移除经校验。确认和读取只显示元数据，回写不会截断录音', () => {
    const { p, word, call } = fixture()
    const ref = { collection: 'lexemes', id: word.id }
    const put = { ...ref, data: { recording } }
    const review = buildReview(p, 'update_record', put, 'zh', (k) => k)
    expect(fieldLabel('recording', 'zh')).toBe(zh.voiceSupport.recording)
    expect(review.items[0].rows[0].value).toContain('voice.wav')
    expect(JSON.stringify(review)).not.toContain('UklGRg')
    call('update_record', put)
    expect(p.lexemes[0].recording).toEqual(recording)
    for (const result of [
      call('get_record', ref),
      call('get_entry', { id: word.id }),
      call('get_record', { ...ref, field: 'recording' })
    ]) {
      expect(JSON.stringify(result)).toContain('voice.wav')
      expect(JSON.stringify(result)).not.toContain('UklGRg')
    }
    const metadata = call('get_record', { ...ref, field: 'recording' }).record
    call('update_record', { ...ref, data: { recording: metadata, notes: 'updated' } })
    expect(p.lexemes[0]).toMatchObject({ recording, notes: 'updated' })
    call('update_record', { ...ref, unset: ['recording'] })
    expect(p.lexemes[0]).not.toHaveProperty('recording')
  })
  it('MCP 不允许图片和录音混用，也不允许路径和无效数据', () => {
    const { word, call, edit } = fixture()
    for (const data of [
      { recording: { ...recording, dataUrl: 'file://test.wav' } },
      { recording: { ...recording, dataUrl: 'data:image/png;base64,YQ==' } },
      { images: [{ id: 'img', caption: '', dataUrl: recording.dataUrl }] },
      { recording: { ...recording, dataUrl: 'data:audio/mpeg;base64,' + 'A'.repeat(3500000) } }
    ]) {
      expect(() => call('update_record', { collection: 'lexemes', id: word.id, data })).toThrow()
    }
    expect(edit).not.toHaveBeenCalled()
  })
})
