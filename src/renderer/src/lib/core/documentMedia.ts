import katex from 'katex'

// MathML 由本机排版，HTML 与 PDF 导出时不需要加载字体或脚本。
export function renderFormula(tex: string): string {
  if (!tex.trim() || tex.length > 4096) return ''
  try {
    return katex.renderToString(tex, {
      output: 'mathml',
      throwOnError: true,
      trust: false,
      maxExpand: 300,
      maxSize: 24,
      strict: 'ignore'
    })
  } catch {
    return ''
  }
}

export const MAX_DOCUMENT_IMAGE = 8 * 1024 * 1024

/** 仅允许内嵌位图。导入、手写源码和文件选择器共用同一条检查路径。 */
export function documentImage(source: string): boolean {
  if (source.length > Math.ceil(MAX_DOCUMENT_IMAGE / 3) * 4 + 32) return false
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(source)
  if (!match || match[2].length % 4) return false
  try {
    const signature = atob(match[2].slice(0, 16))
    switch (match[1]) {
      case 'png':
        return signature.startsWith('\x89PNG\r\n\x1a\n')
      case 'jpeg':
        return signature.startsWith('\xff\xd8\xff')
      case 'webp':
        return signature.startsWith('RIFF') && signature.slice(8) === 'WEBP'
      case 'gif':
        return /^GIF8[79]a/.test(signature)
    }
  } catch {
    return false
  }
  return false
}

export async function readDocumentImage(file: File): Promise<string> {
  if (file.size > MAX_DOCUMENT_IMAGE) return ''
  const source = await new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onerror = reader.onabort = () => resolve('')
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
  if (!documentImage(source)) return ''
  const image = new Image()
  image.src = source
  try {
    await image.decode()
    return source
  } catch {
    return ''
  }
}
