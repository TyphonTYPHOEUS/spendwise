// Checked lines only. Local arithmetic with integer fen. No network or persistent state.
import { existsSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { money, yuan } from './offers.mjs'

function invalid() { throw new TypeError('invalid cart') }
function fields(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !allowed.includes(key))) invalid()
}

function calculate(input) {
  fields(input, ['items', 'shipping', 'fees', 'extraDiscount', 'shown'])
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) invalid()
  const missing = []
  function amount(value, key) {
    if (value == null) {
      missing.push(key)
      return null
    }
    if (typeof value !== 'string' && typeof value !== 'number') invalid()
    const n = money(value)
    if (n == null) invalid()
    return n
  }

  let checked = 0
  const lines = input.items.map((item, i) => {
    fields(item, ['selected','unit','qty','line'])
    if ('selected' in item && typeof item.selected !== 'boolean') invalid()
    if (item.selected === false) return null
    checked++
    // An extended price already includes quantity. Never multiply it again.
    if ('line' in item) {
      if ('unit' in item || 'qty' in item) invalid()
      return amount(item.line, 'items[' + i + '].line')
    }
    const unit = amount(item.unit, 'items[' + i + '].unit')
    if (item.qty == null) {
      missing.push('items[' + i + '].qty')
      return null
    }
    if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 999) invalid()
    return unit == null ? null : unit * item.qty
  })
  if (!checked) invalid()
  const subtotal = missing.length ? null : lines.reduce((n, v) => n + (v ?? 0), 0)
  const shipping = amount(input.shipping, 'shipping')
  const fees = amount(input.fees, 'fees')
  const extraDiscount = amount(input.extraDiscount, 'extraDiscount')
  const shown = input.shown == null ? null : amount(input.shown, 'shown')
  const data = { checked, lines:lines.map(yuan), subtotal:yuan(subtotal), shipping:yuan(shipping),
    fees:yuan(fees), extraDiscount:yuan(extraDiscount), shown:yuan(shown) }
  if (missing.length) return { ...data, status:'incomplete', missing }
  const total = subtotal + shipping + fees - extraDiscount
  if (total < 0) return { ...data, status:'review', reason:'优惠超出整单金额' }
  if (shown != null && shown !== total) {
    return { ...data, status:'review', calculated:yuan(total), reason:'复算结果与画面应付不一致' }
  }
  return { ...data, status:'calculated', total:yuan(total) }
}

export function auditCart(input) {
  fields(input, ['current','alternative'])
  const current = calculate(input.current)
  if (!('alternative' in input)) return { current }
  const alternative = calculate(input.alternative)
  const result = { current, alternative }
  // A numerical difference is not proof of eligibility, equivalence or purchase.
  if (current.status === 'calculated' && alternative.status === 'calculated') {
    const fen = str => Number(str.replace('.', ''))
    result.alternativeMinusCurrent = yuan(fen(alternative.total) - fen(current.total))
  }
  return result
}

if (process.argv[1] && existsSync(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 2) invalid()
    let body = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      body += chunk
      if (body.length > 16384) invalid()
    }
    console.log(JSON.stringify(auditCart(JSON.parse(body.replace(/^\uFEFF/,'')))))
  } catch {
    console.log('{"status":"invalid_input"}')
    process.exitCode = 2
  }
}
