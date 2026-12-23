// Shared model, monetary and single-unit checks. All amounts are integer fen.
export const norm = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
export const literal = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')

function modelPattern(model, flags) {
  const expr = literal(norm(model)).replace(/ /g, '\\s+')
  return new RegExp('(?<![A-Z0-9])' + expr +
    '(?![A-Z0-9+]|[-.][A-Z0-9]|/(?!\\d{1,2}(?:K|英寸|寸)|HDR\\d|\\d{2,3}HZ|IPS\\b)[A-Z0-9]|\\s+(?:Pro|Ultra|Max|Plus|Mini|SE|Lite|Ti|Super)\\b|增强版|升级版)', flags)
}

export function matches(text, model) {
  return !!norm(model) && modelPattern(model, 'i').test(norm(text))
}

export function money(s) {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(norm(s))
  return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : null
}
export const yuan = fen => Number.isSafeInteger(fen) ? (fen / 100).toFixed(2) : null

export function amounts(s) {
  // If one amount is malformed, do not promote the next (often the list price).
  const prices = []
  for (const token of norm(s).split('¥').slice(1)) {
    const m = /^\s*([1-9]\d{0,2}(?:,\d{3}){1,2}|\d{1,7})(?:\s*\.\s*(\d{1,2}))?(?!\d|\s*[.,]\s*[\d.,])/.exec(token)
    if (!m) return []
    const value = money(m[1].replaceAll(',','') + (m[2] ? '.' + m[2] : ''))
    if (value == null) return []
    prices.push(value)
  }
  return prices
}
export const firstPrice = s => amounts(s)[0] ?? null

export function mixedModel(label, model) {
  // A selected label such as "Q27W5 / Q27W5X" still does not identify a single model.
  const prefix = norm(model).match(/^[A-Z]+\d+/i)?.[0]
  if (!prefix) return false
  const rest = norm(label).replace(modelPattern(model,'ig'), ' ')
  return new RegExp('(?<![A-Z0-9])' + literal(prefix) + '(?!\\d)', 'i').test(rest)
}

// A minimum quantity or a divided bundle price is not evidence of a single-unit price.
const multiple = String.raw`(?<![\d.])(?:[2-9]|[1-9]\d+|[二两三四五六七八九十百]+)\s*[件台个只套盒包张瓶双支条本份袋]`
const multiBuy = new RegExp([
  String.raw`${multiple}\s*(?:起|以上|装|组合|同购|合购|到手|每件|可?享|立?减|打折|\d+(?:\.\d+)?折)`,
  String.raw`(?:第|满|买|拍|购|至少|最少|需|起[购订]量?[:为]?|≥|>=)\s*${multiple}`,
  '折合(?:单价|每件)|多件起购'
].join('|'))
export function needsMultiple(text) {
  // A limit is an upper bound. Other conditions in the same text still apply.
  return multiBuy.test(norm(text).replace(/(?:最多|至多|上限|限)\s*(?:可\s*)?(?:购买|购|买|拍)/g, ''))
}
