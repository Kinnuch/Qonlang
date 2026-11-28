/** Unicode 17.0 的独立修饰字母，取自 UnicodeData.txt 的 <super>/<sub> 映射。 */
export const PHONETIC_MODIFIERS = [
  { zh: '小写字母上标', en: 'Superscript', items: Array.from('ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖ𐞥ʳˢᵗᵘᵛʷˣʸᶻ') },
  { zh: '小型大写字母上标', en: 'Superscript small capital', items: Array.from('ʶᶦᶧᶫᶰᶸ𐞀𐞄𐞒𐞔𐞖𐞜𐞣𐞪𐞲') },
  { zh: '大写字母上标', en: 'Superscript capital', items: Array.from('ᴬᴮꟲᴰᴱꟳᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾꟴᴿ꟱ᵀᵁⱽᵂ') },
  {
    zh: '其他语音上标',
    en: 'Phonetic superscript',
    items: Array.from(
      'ʱʴʵˠˤᴭᴲᴽᵄᵅᵆᵊᵋᵌᵑᵓᵔᵕᵙᵚᵜᵝᵞᵟᵠᵡᶛᶝᶞᶟᶡᶢᶣᶤᶥᶨᶩᶪᶬᶭᶮᶯᶱᶲᶳᶴᶵᶶᶷᶹᶺᶼᶽᶾᶿꝰꟸꭜꭝꭞꭟꭩ𐞃𐞅𐞇𐞈𐞉𐞊𐞋𐞌𐞍𐞎𐞏𐞐𐞑𐞓𐞕𐞗𐞘𐞙𐞚𐞛𐞝𐞞𐞟𐞠𐞡𐞢𐞤𐞦𐞧𐞨𐞩𐞫𐞬𐞭𐞮𐞯𐞰𐞳𐞴𐞵𐞶𐞷𐞸𐞹𐞺'
    )
  },
  { zh: '下标字母', en: 'Subscript', items: Array.from('ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓₔᵦᵧᵨᵩᵪ') }
]

/** 尚无独立基字的 AA，以及旧版系统 Unicode 库可能尚未收录的 S。 */
export function modifierBase(symbol: string): string {
  if (symbol === '𐞀') return 'AA'
  if (symbol === '꟱') return 'S'
  return symbol.normalize('NFKD')
}
