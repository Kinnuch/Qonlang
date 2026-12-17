// 从工程模型生成 MCP 使用的字段说明与校验表。无需在渲染进程加载 TypeScript。
// 修改数据模型后执行 node scripts/generate-mcp-model.mjs，--check 只检查同步状态。
import ts from 'typescript'
import { readFileSync, writeFileSync } from 'node:fs'
const base = new URL('../src/renderer/src/lib/', import.meta.url)
const output = new URL('mcp/modelSchema.json', base)
const defs = {},
  sources = new Map()
for (const file of [
  'core/model',
  'core/studyPack',
  'core/toneModel',
  'script/glyphEditor',
  'script/glyphStrokeNodes',
  'script/glyphGeometry'
]) {
  const path = new URL(file + '.ts', base)
  const ast = ts.createSourceFile(
    path.pathname,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  for (const node of ast.statements) {
    if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node))
      sources.set(node.name.text, node)
  }
}
function properties(node) {
  const fields = {},
    required = []
  for (const m of node.members) {
    if (!ts.isPropertySignature(m)) throw Error(m.getText())
    const key = m.name.text
    const desc = m.jsDoc?.[0]?.comment
    fields[key] = {
      ...schema(m.type),
      ...(typeof desc === 'string' ? { description: desc.trim() } : {})
    }
    if (!m.questionToken) required.push(key)
  }
  return { type: 'object', properties: fields, required, additionalProperties: false }
}
function def(name) {
  if (!Object.hasOwn(defs, name)) {
    const node = sources.get(name)
    if (!node) throw Error('未知模型类型 ' + name)
    defs[name] = {}
    defs[name] = ts.isInterfaceDeclaration(node) ? properties(node) : schema(node.type)
  }
  return defs[name]
}
function schema(node) {
  const t = ts.SyntaxKind
  switch (node.kind) {
    case t.StringKeyword:
      return { type: 'string' }
    case t.NumberKeyword:
      return { type: 'number' }
    case t.BooleanKeyword:
      return { type: 'boolean' }
    case t.LiteralType: {
      const lit = node.literal
      const value = ts.isStringLiteral(lit) ? lit.text : JSON.parse(lit.getText())
      return { const: value }
    }
    case t.UnionType: {
      const types = node.types.map(schema)
      return types.every((x) => Object.hasOwn(x, 'const'))
        ? { enum: types.map((x) => x.const) }
        : { anyOf: types }
    }
    case t.IntersectionType: {
      const properties = {},
        required = []
      for (const part of node.types.map(schema)) {
        const obj = part.$ref ? defs[part.$ref.split('/').pop()] : part
        if (!obj.properties) throw Error(node.getText())
        Object.assign(properties, obj.properties)
        required.push(...obj.required)
      }
      return { type: 'object', properties, required, additionalProperties: false }
    }
    case t.TypeLiteral:
      return properties(node)
    case t.ArrayType:
      return { type: 'array', items: schema(node.elementType) }
    case t.TupleType:
      return {
        type: 'array',
        prefixItems: node.elements.map(schema),
        minItems: node.elements.length,
        maxItems: node.elements.length
      }
    case t.ParenthesizedType:
      return schema(node.type)
    case t.ImportType:
    case t.TypeReference: {
      const name = (node.qualifier ?? node.typeName).getText()
      if (name === 'Partial') return schema(node.typeArguments[0])
      if (name === 'Record') {
        const [k, v] = node.typeArguments
        return {
          type: 'object',
          additionalProperties: schema(v),
          ...(k.getText() === 'MorphemeType' ? { propertyNames: def('MorphemeType') } : {})
        }
      }
      if (name === 'Id') return { type: 'string' }
      def(name)
      return { $ref: '#/$defs/' + name }
    }
    default:
      throw Error('尚未支持 ' + node.getText())
  }
}
def('Project')
def('StudySettings')
const content = JSON.stringify(defs, null, 2) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== content)
    throw Error('请重新生成 MCP 数据模型。')
} else writeFileSync(output, content)
console.log('MCP model types:', Object.keys(defs).length)
