// Pure comparison rules. Monetary values stay in integer fen until the final report.
export const platforms = { jd: '京东', taobao: '淘宝', tmall: '天猫' }
export const norm = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
const literal = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')

export function matches(text, model) {
  const expr = literal(norm(model)).replace(/ /g, '\\s+')
  return !!expr && new RegExp('(?<![A-Z0-9])' + expr +
    '(?![A-Z0-9+]|[-.][A-Z0-9]|/(?!\\d{1,2}(?:K|英寸|寸)|HDR\\d|\\d{2,3}HZ|IPS\\b)[A-Z0-9]|\\s+(?:Pro|Ultra|Max|Plus|Mini|SE|Lite|Ti|Super)\\b|增强版|升级版)', 'i').test(norm(text))
}

export function exclude(text) {
  const s = norm(text)
  if (/成新|二手|闲置|翻新|官翻|拆封机|已拆封|已开封|展示机|样机|样品机|瑕疵|维修机|非全新|退换机|工包|拆机|租赁|租用/.test(s)) return '成色或交易方式不符'
  if (/套装|组合装|套餐[一二三四五六七八九\d]|含支架|送支架|\+\s*(?:\w*\s*)?(?:支架|底座)|多件装|[2-9]\s*[台件只]\s*装|整箱/.test(s)) return '套装或数量不符'
  if (/适用[于貼]?|专用配件|替换件|仅售|单卖|底座|支架配件|挂架|支架$|贴膜|保护膜|电源线|转接头|维修|包装箱|空盒|配件链接|补差|定金|订金|尾款|预售|海外购|海外专营|跨境/.test(s)) return '配件或交易条件不同'
  return null
}

export function money(s) {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(norm(s))
  return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : null
}
export const yuan = fen => Number.isSafeInteger(fen) ? (fen / 100).toFixed(2) : null

function amounts(s) {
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

export function postage(text) {
  const s = norm(text).replace(/^(?:(?:快递|运费|普通配送|配送费)\s*:?\s*)/, '')
  if (/^(?:(?:京东|商家|顺丰|全场|全国|快递)?包邮|免运费|免邮|免费)$/.test(s)) return 0
  const m = /^¥?\s*(\d{1,5}(?:\.\d{1,2})?)\s*元?$/.exec(s)
  return m && /运费|配送费|快递|¥|元/.test(norm(text)) ? money(m[1]) : null
}

export function itemURL(site, id, sku) {
  if (!Object.hasOwn(platforms, site) || !/^\d{6,18}$/.test(id) || (sku && !/^\d{6,18}$/.test(sku))) return null
  if (site === 'jd') return 'https://item.jd.com/' + id + '.html'
  const host = site === 'tmall' ? 'detail.tmall.com' : 'item.taobao.com'
  return 'https://' + host + '/item.htm?id=' + id + (sku ? '&skuId=' + sku : '')
}

// A card can guide which page to open, never what price to rank.
export function shortlist(cards, request, sites) {
  const seen = new Set(), shops = new Set(), primary = [], reserve = []
  let rejected = 0
  for (const c of cards) {
    const key = c.site + ':' + c.id
    if (!sites.includes(c.site) || !itemURL(c.site, c.id) || seen.has(key)) continue
    seen.add(key)
    if (!matches(c.title, request.model) || exclude(c.title + ' ' + c.shop) || c.used) {
      rejected++
      continue
    }
    const seller = c.site + ':' + (c.shop || c.id)
    const clean = { site: c.site, id: c.id, hint: firstPrice(c.price), promo: c.promo, shop: c.shop }
    if (shops.has(seller)) reserve.push(clean)
    else { shops.add(seller); primary.push(clean) }
  }
  const byHint = (a,b) => (a.hint ?? Infinity) - (b.hint ?? Infinity)
  const list = primary.sort(byHint)
  // Retain one official offer for comparison even if an unrelated variant looks cheaper.
  const official = list.find(c => /京东自营|官方旗舰店/.test(c.shop)) ||
    list.find(c => /旗舰店/.test(c.shop))
  if (official && request.limit > 1 && list.indexOf(official) >= request.limit) {
    list.splice(list.indexOf(official), 1)
    list.splice(request.limit - 1, 0, official)
  }
  return { scanned: seen.size, rejected, items: list.concat(reserve.sort(byHint)).slice(0, request.limit) }
}

function mixedModel(label, model) {
  // A selected label such as "Q27W5 / Q27W5X" still does not identify a single model.
  const prefix = norm(model).match(/^[A-Z]+\d+/i)?.[0]
  if (!prefix) return false
  const rest = norm(label).replace(new RegExp(literal(norm(model)), 'ig'), ' ')
  return new RegExp('(?<![A-Z0-9])' + literal(prefix) + '(?!\\d)', 'i').test(rest)
}

export function choose(options, model, specs = []) {
  const hits = options.filter(o => matches(o.label, model))
  const singles = hits.filter(o => !exclude(o.label))
  let choices = singles.filter(o => !mixedModel(o.label,model))
  if (singles.length && !choices.length) return {review:'同一选项含有多个相近型号'}
  for (const spec of specs) {
    const narrowed = choices.filter(o => matches(o.label,spec))
    if (narrowed.length) choices = narrowed
  }
  const available = choices.filter(o => !o.disabled)
  if (available.length > 1) return { review: '多个可选同款规格，需确定版本或套餐' }
  if (available.length === 1) return { option: available[0] }
  if (choices.length) return { excluded: '目标规格不可选或无货', unavailable: choices[0].label }
  if (hits.length) return { excluded: exclude(hits[0].label) }
  return { review: '未找到可确认的目标规格', missing:true }
}

// A minimum quantity or a divided bundle price is not evidence of a single-unit price.
const multiple = String.raw`(?<![\d.])(?:[2-9]|[1-9]\d+|[二两三四五六七八九十百]+)\s*[件台个只套盒包张瓶双支条本份袋]`
const multiBuy = new RegExp([
  String.raw`${multiple}\s*(?:起|以上|装|组合|同购|合购|到手|每件|可?享|立?减|打折|\d+(?:\.\d+)?折)`,
  String.raw`(?:第|满|买|拍|购|至少|最少|需|起[购订]量?[:为]?|≥|>=)\s*${multiple}`,
  '折合(?:单价|每件)|多件起购'
].join('|'))
function needsMultiple(text) {
  // A limit is an upper bound. Other conditions in the same text still apply.
  return multiBuy.test(norm(text).replace(/(?:最多|至多|上限|限)\s*(?:可\s*)?(?:购买|购|买|拍)/g, ''))
}
const quantityReview = '需核实单买一件的价格和起购量'

const gates = [
  [/补贴|国补|消费券/, '补贴资格'], [/券|领后|领减|领取/, '领券或领取资格'],
  [/会员|PLUS|88VIP|VIP|专享/i, '会员或专享'], [/新人|新客|首单/, '新客'],
  [/以旧换新|折抵|回收/, '以旧换新'], [/分期|白条|支付优惠|银行卡/, '支付方式'],
  [/满\d|满减|跨店|多件|拼团|凑单/, '满减或组合'], [/返现|返红包|红包|淘金币|京豆|积分/, '返利或抵扣'],
  [/学生|教育|限地区|限时抢|限量|预定|预约|直播|粉丝|关注|咨询/, '其他资格']
]

export function parsePrice(site, block, main = '') {
  // Only the active price panel. Ignore potential perks and installment examples.
  const raw = String(block || '').normalize('NFKC').split(/可再享|还可享|新增商品价格解释|价格说明/)[0]
  const [top, applied = ''] = raw.split(/已享受\s*:?/)
  const header = norm(top.split(/累计评价|降价通知|签到领豆/)[0])
  const nums = amounts(header)
  const shown = nums[0]
  const rules = applied.split(/\n/).map(norm).filter(Boolean)
  const details = [header, ...rules].join(' ').replace(/补贴[|｜\s]*领后/g,'补贴')
  const conditions = gates.filter(([pattern]) => pattern.test(details)).map(([,label]) => label)
  const result = { shown, conditions, reductions: [] }
  const review = reason => ({ ...result, review: reason })
  if (needsMultiple(details)) return review(quantityReview)
  if (!shown || /起价|起售|[0-9]\s*元?\s*起|起步|预估|预计|定金|订金|尾款|每期|每月|每周|\/(?:期|月|天|日)|[~至]|[-–]\s*¥?\s*\d/.test(header)) return review('缺少明确的单品现价')
  if (site === 'jd' && firstPrice(main) !== shown) return review('主价格与明细未对齐')
  if (nums.length > 2 || (nums.length > 1 && !/优惠前|原价|划线价|领后价|券后价|补贴价|会员价|到手价|折前|日常价/.test(header))) return review('价格口径不清')
  if (nums[1] > shown) result.reference = nums[1]
  const cut = applied.match(/(?:领后减|券满\d+减|减免)\s*¥?(\d+(?:\.\d{1,2})?)(?![\d.])/)
  if (cut && result.reference && rules.length === 1) {
    if (result.reference - money(cut[1]) !== shown) return review('页面前后价格与减免金额不一致')
    result.included = money(cut[1])
  }
  if (nums[1] && nums[1] < shown) return review('价格顺序待核')
  if (/原价|划线价|优惠前|折前/.test(header.split('¥')[0])) return review('只看到优惠前价格')
  const alreadyNet = /优惠后|折后|到手价|券后|领后|补贴后|补贴价|活动价|直降后|会员价|立减后|减后价/.test(header)
  if (alreadyNet || !rules.length) {
    if (conditions.length && !alreadyNet && !/专享价|新人价|PLUS价|新客价/.test(header)) return review('无法确认所示价格是否含条件优惠')
    return { ...result, price: shown, kind: conditions.length ? 'conditional' : 'page' }
  }
  // No net label. Only estimate from explicit, current, fixed reductions.
  for (const line of rules) {
    const m = /^(?:(?:官方|超级|限时|平台|商品|店铺)?立减(?:\d+(?:\.\d+)?%省)?|领(?:政府)?补贴省)\s*¥?(\d+(?:\.\d{1,2})?)元?$/.exec(line)
    if (!m || !money(m[1])) return review('优惠规则或叠加关系待核')
    result.reductions.push(money(m[1]))
  }
  const price = shown - result.reductions.reduce((s,n) => s + n, 0)
  if (price <= 0) return review('扣减金额异常')
  return { ...result, price, kind: 'estimate' }
}

export function jdSingleSKU(page, model) {
  // Some JD SKU-specific pages use a configuration name instead of the model code.
  const title = norm(page.title).toUpperCase(), selected = norm(page.selected.join(' ')).toUpperCase()
  if (page.site !== 'jd' || page.sku !== page.id || !selected || !matches(title, model) ||
      !title.endsWith(norm(model).toUpperCase())) return false
  const other = title.slice(0, -norm(model).length) + ' ' + selected
  const prefix = norm(model).match(/^[a-z]+\d+/i)?.[0]
  if (!prefix || new RegExp(literal(prefix) + '[A-Z0-9]', 'i').test(other)) return false
  const traits = new Set(selected.match(/\d+(?:\.\d+)?(?:英寸|HZ|K|GB|TB)|HDR\d+/g))
  return traits.size >= 3 && [...traits].every(t => new RegExp('(?<![0-9])' + literal(t)).test(title))
}

// The page's default variant is a lead, never proof of buyer intent or a ranked offer.
export function inspectOffer(candidate, page) {
  const { site, id, sku } = candidate
  const result = { site:platforms[site], url:itemURL(site,id,sku), checkedAt:page.checkedAt }
  const review = reason => ({ ...result, reason })
  if (page.issue) return review(page.issue)
  if (page.site !== site || page.id !== id) return review('跳转后的商品与目标链接不符')
  if ((sku && page.sku !== sku) || (site === 'jd' && page.sku !== id)) return review('页面与链接指定的规格编号不一致')
  result.title = page.title
  result.selected = page.selected
  if (!page.stable) return review('只读到商品线索，价格信息不足或尚未稳定')
  result.shop = page.shop
  result.stock = page.stock
  result.qty = page.qty
  if (!page.title || !page.sku || !itemURL(site,id,page.sku) || !page.complete || !page.selected?.length) {
    return review('还不能确定所选规格，请核对型号与选项')
  }
  result.url = itemURL(site,id,page.sku)
  result.sku = page.sku
  result.selection = sku || site === 'jd' ? '链接指定' : '页面默认，需确认'
  const labels = page.selected.join(' ')
  const excluded = exclude(labels) || exclude(page.title)
  if (excluded) return review(excluded)
  if (page.qty !== 1 || needsMultiple(page.title) || needsMultiple(labels)) return review(quantityReview)
  if (page.disabled || !['有货','可购买','库存紧张'].includes(page.stock)) return review('未确认当前规格可购买')
  if (page.extra) return review('需确认附加费用或特殊购买条件')
  const price = parsePrice(site,page.block,page.main)
  if (price.review) return review(price.review)
  result.displayed = yuan(price.shown)
  result.shipping = yuan(postage(page.shipping))
  result.conditions = price.conditions
  if (page.promo && !price.conditions.length) return review('页面另有优惠提示，资格待核')
  result.priceKind = price.kind
  if (!result.shop || result.shipping == null) return review('商家或运费待核')
  return result
}

export function evaluateOffer(candidate, page, request) {
  const { site, id, hint } = candidate
  const row = { site: platforms[site], url: itemURL(site,id), checkedAt: page.checkedAt,
    listing: yuan(hint) }
  const review = reason => ({ ...row, kind: 'review', reason })
  const excludeRow = reason => ({ ...row, kind: 'excluded', reason })
  if (page.issue) return review(page.issue)
  if (page.site !== site || page.id !== id) return review('跳转后的商品与目标链接不符')
  if (candidate.fromID) row.originalListing = itemURL(site,candidate.fromID)
  row.shop = page.shop || candidate.shop || null
  row.selected = page.selected
  row.stock = page.stock
  row.qty = page.qty
  if (page.unavailable) {
    row.unavailable = page.unavailable
    row.stock = '目标规格不可选'
  }
  if (page.excluded) return excludeRow(page.excluded)
  if (page.review) return review(page.review)
  if (!page.sku || !itemURL(site,id,page.sku)) return review('未锁定规格编号')
  row.sku = page.sku
  row.url = itemURL(site,id,page.sku)
  const selected = page.selected.join(' ')
  if (!page.title || (request.brand && !norm(page.title + ' ' + selected).toUpperCase().includes(request.brand.toUpperCase()))) return review('品牌或商品标题待核')
  if (exclude(selected) || exclude(page.title)) return excludeRow(exclude(selected) || exclude(page.title))
  if (page.stock === '无货' || page.disabled) return excludeRow('所选规格无货或不可选')
  if (needsMultiple(page.title) || needsMultiple(selected)) return review(quantityReview)
  if (mixedModel(selected,request.model)) return review('同一选项含有多个相近型号')
  if (matches(selected, request.model)) row.match = '已选规格'
  else if (jdSingleSKU(page, request.model)) row.match = '京东独立 SKU 标题与已选配置交叉核对'
  else return review('已选规格无法确认完整型号')
  if (request.specs?.some(spec => !page.selected.some(label => matches(label,spec)))) return review('所选配置与指定规格尚未完全对齐')
  if (!page.complete || page.qty !== 1) return review('还有未选规格或数量未确认是一件')
  if (!page.stable) return review('规格切换后价格尚未稳定')
  if (!['有货','可购买','库存紧张'].includes(page.stock)) return review('尚未确认在售')
  if (!row.shop) return review('商家身份待核')
  const price = parsePrice(site, page.block, page.main)
  const shipping = postage(page.shipping)
  Object.assign(row, { displayed: yuan(price.shown), shipping: yuan(shipping),
    conditions: price.conditions, deductions: price.reductions.map(yuan) })
  if (price.reference) row.otherDisplayed = yuan(price.reference)
  if (price.included) row.alreadyDeducted = yuan(price.included)
  if (candidate.promo || page.promo) row.promotionHint = page.promo || candidate.promo
  if (hint && price.shown && hint !== price.shown) row.listingDiffers = true
  if (!price.conditions.length && row.promotionHint && (hint == null || price.shown !== hint)) row.promotionUnverified = true
  if (price.review) return review(price.review)
  if (row.promotionHint && !price.conditions.length && price.kind === 'page' &&
      ((row.promotionHint === '补贴' && hint === price.shown) || row.promotionHint === '领券')) return review('优惠提示与价格资格尚未对齐')
  row.item = yuan(price.price)
  if (shipping == null) return review('运费未知或有条件')
  if (page.extra) return review('还有必选费用或特殊购买条件')
  const sum = price.price + shipping
  row.total = yuan(sum)
  if (request.baseline != null) row.belowReference = yuan(request.baseline - sum)
  return { ...row, kind: price.kind }
}

export function report(request, observations, coverage) {
  const out = { target: [request.brand, request.model].filter(Boolean).join(' '),
    currency: 'CNY', quantity: 1, specifications: request.specs || [], reference: yuan(request.baseline), coverage,
    page: [], conditional: [], estimate: [], review: [], excluded: [] }
  const seen = new Map(), conflicts = new Set()
  for (const { candidate, page } of observations) {
    const offer = evaluateOffer(candidate, page, request)
    const key = offer.url
    if (conflicts.has(key)) continue
    const prev = seen.get(key)
    if (!prev || (prev.kind === 'review' && offer.kind !== 'review')) seen.set(key, offer)
    else if ((prev.total && offer.total && (prev.total !== offer.total || prev.kind !== offer.kind)) ||
      (prev.total && offer.kind === 'excluded') || (offer.total && prev.kind === 'excluded')) {
      conflicts.add(key)
      seen.set(key, { site: offer.site, url: key, kind: 'review', reason: '同一规格的报价或可购状态不一致' })
    }
  }
  for (const {kind, ...offer} of seen.values()) out[kind].push(offer)
  for (const group of [out.page, out.conditional, out.estimate]) group.sort((a,b) => money(a.total) - money(b.total))
  out.distinctShops = new Set(out.page.map(o => o.shop)).size
  return out
}
