import { zipFiles } from './zip'

interface Worksheet {
  name: string
  headings: string[]
  widths: number[]
  rows: string[][]
}
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const namespace = 'http://schemas.openxmlformats.org/package/2006/relationships'
const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'

// Excel 也会解码 _xHHHH_。先转义文字中的同形片段，避免改变造语拼写。
// 畸形代理项与 XML 1.0 禁止的控制字符不能直接写入 XML。
function xml(value: string): string {
  return value
    .replace(/_(?=x[\dA-Fa-f]{4}_)/g, '_x005F_')
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
}
function tabName(name: string, seen: Set<string>): string {
  // 自定义界面语言也可能把两个页签翻成相同的名称。
  const base =
    name
      .replace(/[\\/?:*[\]]/g, ' ')
      .trim()
      .replace(/^'+|'+$/g, '')
      .trim() || 'Sheet'
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? '' : ' (' + index + ')'
    const prefix = base
      .slice(0, 31 - suffix.length)
      .replace(/[\ud800-\udbff]$/, '')
      .replace(/'+$/, '')
    const next = prefix + suffix
    if (!seen.has(next.toUpperCase())) {
      seen.add(next.toUpperCase())
      return next
    }
  }
}

const styles =
  declaration +
  `<styleSheet xmlns="${main}">
 <fonts count="3">
  <font><sz val="11"/><color rgb="FF203D42"/><name val="Calibri"/></font>
  <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  <font><b/><sz val="11"/><color rgb="FF12605C"/><name val="Calibri"/></font>
 </fonts>
 <fills count="4">
  <fill><patternFill patternType="none"/></fill>
  <fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF12605C"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFEEF7F6"/><bgColor indexed="64"/></patternFill></fill>
 </fills>
 <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
 <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
 <cellXfs count="6">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" indent="1" horizontal="left"/></xf>
  ${[0, 3].flatMap((fill) => [0, 2].map((font) => `<xf numFmtId="49" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" horizontal="left" wrapText="1" indent="1"/></xf>`)).join('')}
 </cellXfs>
 <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`
function column(index: number): string {
  let col = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    col = String.fromCharCode(65 + ((n - 1) % 26)) + col
  return col
}
function sheetXml(sheet: Worksheet): string {
  if (sheet.rows.length >= 1048576 || sheet.headings.length > 16384) throw new RangeError('XLSX')
  const columns = sheet.widths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join('')
  const range = 'A1:' + column(sheet.headings.length - 1) + (sheet.rows.length + 1)
  const row = (values: string[], number: number): string => {
    const cells = values
      .map((v, i) => {
        if (v.length > 32767) throw new RangeError('XLSX')
        const style = number === 1 ? 1 : 2 + (number % 2) * 2 + (i === 1 ? 1 : 0)
        // 全部以字符串写入；即使以等号、加号等开头，也不会变成公式或数字。
        return `<c r="${column(i)}${number}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`
      })
      .join('')
    return `<row r="${number}"${number === 1 ? ' ht="26" customHeight="1"' : ''}>${cells}</row>`
  }
  return (
    declaration +
    `<worksheet xmlns="${main}">
 <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
 <dimension ref="${range}"/>
 <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
 <sheetFormatPr defaultRowHeight="21"/><cols>${columns}</cols>
 <sheetData>${row(sheet.headings, 1)}${sheet.rows.map((r, i) => row(r, i + 2)).join('')}</sheetData>
 <autoFilter ref="${range}"/>
 <pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
 <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" paperSize="9"/>
 </worksheet>`
  )
}

/** 生成只有文本、样式和筛选器的标准 Excel 工作簿，桌面端和网页版使用相同的字节。 */
export function spreadsheet(sheets: Worksheet[]): Uint8Array {
  const seen = new Set<string>()
  const tabs = sheets
    .map(
      (s, i) =>
        `<sheet name="${xml(tabName(s.name, seen))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join('')
  const entries: Record<string, string> = {
    '[Content_Types].xml':
      declaration +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${contentType}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${contentType}styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${contentType}worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':
      declaration +
      `<Relationships xmlns="${namespace}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':
      declaration +
      `<workbook xmlns="${main}" xmlns:r="${rel}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${tabs}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      declaration +
      `<Relationships xmlns="${namespace}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles
  }
  sheets.forEach((sheet, i) => {
    entries['xl/worksheets/sheet' + (i + 1) + '.xml'] = sheetXml(sheet)
  })
  return zipFiles(entries)
}
