import type { InflectedForm, Lexeme } from './model'

/** 格位文字由作者指定，重填表面形式、回到推导值与更新推导缓存时均保留。 */
export function slotWriting(
  old?: InflectedForm
): Pick<InflectedForm, 'scriptForms' | 'scriptPrefixes'> {
  return {
    ...(old?.scriptForms && { scriptForms: { ...old.scriptForms } }),
    ...(old?.scriptPrefixes && {
      scriptPrefixes: Object.fromEntries(
        Object.entries(old.scriptPrefixes).map(([id, prefix]) => [id, { ...prefix }])
      )
    })
  }
}

export function setFormSurface(word: Lexeme, key: string, value: string): void {
  word.forms[key] = {
    ...slotWriting(word.forms[key]),
    surface: value,
    derived: false,
    override: true,
    trace: []
  }
}

export function setFormScript(form: InflectedForm, scriptId: string, value: string): void {
  if (value) {
    ;(form.scriptForms ??= {})[scriptId] = value
  } else if (form.scriptForms) {
    delete form.scriptForms[scriptId]
    if (!Object.keys(form.scriptForms).length) delete form.scriptForms
  }
}

export function setFormPrefix(
  form: InflectedForm,
  scriptId: string,
  prefix: { form: string; output: string }
): void {
  if (prefix.form || prefix.output) {
    ;(form.scriptPrefixes ??= {})[scriptId] = prefix
  } else if (form.scriptPrefixes) {
    delete form.scriptPrefixes[scriptId]
    if (!Object.keys(form.scriptPrefixes).length) delete form.scriptPrefixes
  }
}
