// Treat every Goofish listing as resale, even when the seller claims it is factory sealed.
// Free-form seller text stays in the browser bridge. Emit only bounded product facts.
import { existsSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { matches, mixedModel, money, needsMultiple, norm, yuan } from './product.mjs'

const unknown = '未说明'
const warnings = '核对购买凭证、厂家保修能否转移、验货和退换条件，勿默认享有店铺售后。'

export function skipResale(value) {
  const s = norm(value)
  if (/已售出|已卖出|已下架|交易关闭|宝贝不存在|已被拍下/.test(s)) return '商品已售出或下架'
  if (/求购|求收|求租|高价回收|回收价|收一[台个件]|出租|租赁|以物换物|换购专用|竞拍|拍卖|求换/.test(s))
    return '求购、回收或其他交易方式'
  if (/定金|订金|补差|尾款|押金|占位价|标价非实价|非实际售价|非实价|勿拍|别拍|不要拍|请勿下单|链接价不卖|不需要拍|价格有波动|仅供展示|代拍链接/.test(s))
    return '非单件完整售价'
  const parts = s.replace(/(?:带|有|配有|含|赠送|含有|配件齐全[, ]?)(?:原装)?支架和?底座/g,' ')
  if (/只有箱子|只卖箱|仅箱子|纸箱.{0,8}(?:泡沫|打包|搬家)|包装带泡沫|(?:包装箱|包装盒|泡沫|纸箱|支架|底座).{0,12}(?:单卖|闲置了|同系列通用)|支架和底座|支架底座|^.{0,20}显示器(?:原装)?(?:支架|包装箱|纸箱)(?:[ ,，。]|$)/.test(parts))
    return '包装或支架等配件'
  if (/适用于|专用配件|配件链接|仅售配件|配件机|拆机件|尸体机|故障机|维修服务|维修费|不含主机|无主机|空盒|空箱|只有包装|仅包装|单卖(?:包装|支架|底座|电源|屏幕)|(?<!自带|附带|带|有|含|送|配|原装|缺|无|不带|原)(?:支架|底座|挂架|保护膜|贴膜|转接头|电源线|包装盒|包装箱)$/.test(parts))
    return '配件、故障机或服务'
  return null
}

// Match an explicit delivery charge in either word order without treating a listing price as freight.
function shippingPhrases(s) {
  return norm(s)
    .replace(/(?:七天|7天)?(?:无理由)?(?:包邮退|退货包邮|退货免邮|退换货包邮)|(?:退换?货|退回|退件|退货时|寄回)(?:的)?(?:邮费|运费)(?:由)?(?:买家|卖家)?(?:承担|自理|自付|到付)?(?:\s*\d+(?:\.\d+)?元)?/g,' ')
    .replace(/(?:外加|另加|另付|加收|另收|另需|需付|另出|加)\s*¥?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:元|块)\s*(?:的)?(?:快递费?|运费|邮费)(?!险)/g, '运费$1元')
    .replace(/(?:外加|另加|另付|加收|另收|另出)\s*(快递费?|运费|邮费)(?=\s*[:¥\d])/g,'$1')
    .replace(/(运费|邮费|快递费)\s*(?:另付|另收|另加|外加|加收)(?=\s*[:¥\d])/g,'$1')
}

// A pickup-only or collect-on-delivery offer has no known delivered total.
export function delivery(label, description = '') {
  const platform = shippingPhrases(label)
  const text = norm(platform+' '+shippingPhrases(description))
  const result = (shippingMode, fee=null) => ({ shippingMode, shipping:yuan(fee) })
  const restricted = /不(?:联系|咨询|沟通|问|确认|私聊).{0,5}不发货|(?:直接|私自|自行|擅自|直接拍|未沟通|未联系)拍?.{0,4}不发货|先联系再发货|拍前(?:务必|必须|请)?(?:联系|咨询|沟通)/.test(text)
  const pickup = /(?:只|仅|限|必须)(?:支持|接受|限)?(?:同城|本地|线下)?(?:自提|面交|当面交易)|(?:自提|面交)限定/.test(text) ||
    /^(?:同城)?(?:自提|面交)$/.test(platform)
  const collect = /到付|货到付款/.test(text.replace(/(?:不支持|不接受|不可|不能|拒绝)(?:货到付款|到付)/g,''))
  const withoutFree = text.replace(/(?:不(?:支持|含|提供|能|可|接受|是)?|非|没有|无法)\s*(?:包邮|免邮|免运费)/g,'')
  const buyer = withoutFree!==text || /(?:邮费|运费|快递费)(?:由)?(?:自理|买家|另算|另计|实收|自付)|买家(?:付|承担|出)(?:邮费|运费)|(?:不含|不包含|不承担|自理)(?:邮|运)费|邮费另付|运费另付/.test(text)
  const free = /包邮|免运费|免邮|卖家(?:承担|包)(?:邮费|运费)/.test(withoutFree)
  const gated = /(?:不一定|不保证|是否|能否|可否|视情况|不确定)(?:包邮|免邮|免运费)|包邮(?:吗|么|\?)|偏远|部分地区|限地区|不含港澳|不包.{0,4}(?:疆|藏)|满.{0,8}包邮|(?:同城|江浙沪|省内|本地|有条件|可谈|议价|不刀|不议价|原价|标价|直拍|拍下|可以|可)包邮|包邮(?:仅限|另议|除外|需|加)|运费以|按地区|(?:邮费|运费|快递费|邮费另加|快递)\s*:?\s*¥?\s*\d[\d.]*\s*[元块]?\s*(?:起|到|[-~至]|左右|以实际为准)|运费险|邮费补贴/.test(text)
  const prices = [...text.matchAll(/(?:运费|邮费|快递费|邮费另加|快递)\s*:?\s*¥?\s*(\d{1,5}(?:\.\d{1,2})?)(?![\d.]|,\d)(?=\s*(?:元|块|$|[,;。!、]|[运邮]费|快递|可自提))/g)]
    .map(m=>money(m[1]))
  if (/^¥?\s*\d{1,5}(?:\.\d{1,2})?\s*元?$/.test(platform))
    prices.push(money(platform.replace(/[^\d.]/g,'')))
  const fees = new Set(prices.filter(v=>v!=null))
  if (restricted) return result('发货需另行确认')
  if (/不支持自提|不接受自提|不能自提/.test(text) && pickup) return result('交付条件待核')
  if (pickup) return result('仅自提')
  if (/不发快递|不发货|不邮寄|不出外地|外地不发|不支持邮寄|仅限同城/.test(text))
    return result(/自提|面交|当面交易/.test(text) ? '仅自提' : '交付条件待核')
  if (collect) return result('到付')
  if (gated) return result('地区或包邮条件待核')
  if (fees.size>1 || (free && (buyer || prices.some(f=>f>0))) || (buyer && fees.has(0)))
    return result('运费信息冲突')
  if (fees.size) return result(fees.has(0) ? '包邮' : '明确运费', [...fees][0])
  if (buyer) return result('邮费自理')
  if (free) return result('包邮',0)
  if (/自提|面交/.test(text)) return result('可自提，邮费待核')
  return result('运费未说明')
}

function claims(text) {
  const grade = text.match(/(?:[1-9](?:\.[1-9])?|9[0-9]|[一二三四五六七八九]五?|九九)成新|(?:9\d|九九|九五)新/)?.[0]
  const condition = /翻新|官翻/.test(text.replace(/(?:非|不是|无)翻新/g,'')) ? '翻新' :
    /(?:已拆封|已开封|拆封未用|仅拆封|仅开封|拆封未使用|已激活|仅拆未用|仅拆箱)/.test(text) ? '已拆封或激活' :
    grade || (/非全新|不是全新|自用过|用过|已使用|二手(?!平台)/.test(text) ? '二手或使用过' :
    /未拆封|未开封|原封未拆|全新原封|全新未拆/.test(text) ? '未拆封' :
    /全新/.test(text) ? '全新，拆封情况待核' : unknown)
  const box = /无(?:原)?(?:包装|盒|箱)|(?:盒|包装|箱)丢|没(?:有)?原箱|无箱说|裸机/.test(text) ? '缺包装或箱说' :
    /箱说齐全|箱说全|原箱原说|盒说齐全/.test(text) ? '箱说齐全' :
    /有原(?:包装|盒|箱)|带原(?:包装|盒|箱)|原包装齐全|原箱在|原包装完好|原包装完整/.test(text) ? '有原包装' :
    /包装|箱说|原盒|原箱/.test(text) ? '提及包装，箱说待核' : unknown
  const accessories = /裸机|缺(?:少)?(?:线|配件|底座|电源|支架)|无配件|配件不全|仅主机|不带配件/.test(text) ? '裸机或缺配件' :
    /配件(?:全齐|齐全|全|都在)|全套配件|配件完整|附件齐全/.test(text) ? '配件齐全' : unknown
  const warranty = /已过保|(?<!没|未|没有)过保|无保修|无质保|不在保|保修过期|脱保|不保修|无保(?!留)/.test(text) ? '过保或无保修' :
    /店保|个人保修/.test(text) ? '非厂商保修' :
    /在保|未过保|没过保|没有过保|保修期内|质保期内|保修至|保修到|剩余保修/.test(text) ? '声称在保，期限及转移待核' :
    /联保|保修|质保/.test(text) ? '提及保修，有效性待核' : unknown
  const proof = /无票|没票|无发票|没(?:有)?发票|无购买凭证|发票丢/.test(text) ? '缺凭证或发票' :
    /有发票|带发票|发票齐全|有购买凭证|可提供(?:购买凭证|发票)/.test(text) ? '声称有凭证' : unknown
  const concerns = []
  if (/磕碰|划痕|瑕疵|坏点|维修|拆修|暗病|漏液|故障|进水/.test(text.replace(/(?:无|没|未|没有|从未)(?:磕碰|划痕|瑕疵|坏点|维修|拆修|暗病|漏液|故障|进水)/g,'')))
    concerns.push('核实损伤或维修情况')
  if (/不退不换|概不退|不接受退|不支持退|售出不退|不退货/.test(text)) concerns.push('卖家声明限制退换')
  return { condition, box, accessories, warranty, proof, concerns }
}

function askingPrice(value) {
  // Never use an original price, nearby listing, per-month amount, bargain target or range.
  const match = /^¥?\s*((?:[1-9]\d{0,2}(?:,\d{3}){1,2}|\d{1,7})(?:\s*\.\s*\d{1,2})?)\s*元?$/.exec(norm(value))
  return match ? money(match[1].replace(/[\s,]/g,'')) : null
}

function modelHints(s) {
  // Return candidate model tokens for a link-only request, never the full title or seller bio.
  const tokens = norm(s).match(/\b[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*(?:\s+(?:Pro|Ultra|Plus|Max|Mini|Ti))?\b/gi) || []
  return [...new Set(tokens.filter(x=>x.length<=36 && /[a-z]/i.test(x) &&
    /\d/.test(x) && !/\d{7}|^\d+(?:GB|TB|Hz|W|K|G|mAh|inch)$|^(?:wx|qq|id|vx|tel|sn)/i.test(x)))].slice(0,4)
}

// Both search and single-link inspection call this translator before returning any fields.
export function listingFacts(view, request) {
  const { title, description, block, shipping, stock } = view
  const text = norm([title, description].filter(Boolean).join(' '))
  const row = { source:'闲鱼挂牌', modelHints:modelHints(title || description),
    stock, ...claims(text), ...delivery(shipping,text), reminder:warnings }
  const hold = (reason,kind='review') => ({ ...row, kind, reason })
  if (!view.stable) return hold('页面未稳定，无法核实挂牌信息')
  if (stock==='已售出' || stock==='已下架') return hold('商品已售出或下架','excluded')
  const problem = skipResale(title) || skipResale(text)
  if (problem) return hold(problem,'excluded')
  const price = askingPrice(block)
  if (!price || view.special || /平替|同款面板|替代款|仿制|比肩|标价(?:仅供参考|不卖|为定金)|价格面议|标的是|拍下改价|拍前改价|一物一价|砍价后|起拍价/.test(text))
    return hold('未确认单件完整标价')
  row.displayed = yuan(price)
  if (!text || view.truncated) return hold('描述缺失或不完整')
  if (needsMultiple(text) || /[两二三四五六七八九2-9]\s*[件台个只]\s*(?:一起|共|总价|合售|打包)|打包价|整批|一对价|多款可选|套餐价/.test(text))
    return hold('需确认单件价格及配置')
  if (/\d+\s*(?:[GT]B?)?\s*(?:\/|、|或)\s*\d+\s*[GT]B?(?![A-Z])/i.test(text))
    return hold('同一条挂牌含多种容量')
  if (request) {
    const {model,brand,specs=[]} = request
    if (!matches(text,model) || mixedModel(text,model)) return hold('未能确定唯一同款型号')
    if (brand && !text.toUpperCase().includes(norm(brand).toUpperCase())) return hold('品牌待核')
    if (specs.some(s=>!matches(text,s))) return hold('指定规格待核')
    row.match = '闲鱼商品描述'
  }
  if (stock!=='在售' && stock!=='截图未核库存') return hold('可售状态待核')
  if (row.shipping==null) return hold(row.shippingMode+'，无法计算送达总价')
  if (/另收费|另收|另付|另加|外加|加价|额外费用|需补|不含税|手续费/.test(shippingPhrases(text))) return hold('其他必付费用待核')
  return { ...row, kind:'resale', total:yuan(price+money(row.shipping)) }
}

export function compareResale(rows, newOffer) {
  rows.sort((a,b)=>money(a.total)-money(b.total))
  if (!newOffer) return
  for (const row of rows) {
    const delta = money(newOffer.total)-money(row.total)
    row.newPageTotal = newOffer.total
    row.belowNew = yuan(delta)
    if (delta<=0) row.reminder = '与普通新货页面总价相比没有价格优势。'+warnings
  }
}

// Optional offline aid for the host's visual reading. No image, seller identifier or URL is needed.
export function checkPicture(input) {
  const invalid = () => { throw new TypeError('invalid picture facts') }
  if (!input || typeof input!=='object' || Array.isArray(input) ||
    Object.keys(input).some(k=>!['model','details','price','shipping','newTotal'].includes(k))) invalid()
  for (const value of Object.values(input)) {
    if (value!=null && (typeof value!=='string' || value.length>360 ||
        /@|https?:|www\.|[0-9]{7}|手机号|微信|收货|地址|电话|订单号|验证码|联系我/i.test(value))) invalid()
  }
  if (!norm(input.model) || !norm(input.details) || !norm(input.price)) invalid()
  const baseline = money(input.newTotal)
  if (input.newTotal!=null && !baseline) invalid()
  const offer = listingFacts({ title:input.details, block:input.price, shipping:input.shipping,
    stock:'截图未核库存', stable:true }, {model:input.model})
  const { kind, total, modelHints, source, ...facts } = offer
  const result = { source:'闲鱼截图转录', status:kind==='resale' ? 'calculated' : kind, ...facts }
  if (total) result.projectedTotal = total
  if (total && baseline) {
    const diff = baseline-money(total)
    result.belowNew = yuan(diff)
    if (diff<=0) result.reminder = '按图计算没有价格优势。'+warnings
  }
  return result
}

if (process.argv[1] && existsSync(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url) {
  try {
    if (process.argv.length!==2) throw new Error()
    let body = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      body += chunk
      if (body.length>4096) throw new Error()
    }
    console.log(JSON.stringify(checkPicture(JSON.parse(body.replace(/^\uFEFF/,'')))))
  } catch {
    console.log('{"status":"invalid_input"}')
    process.exitCode = 2
  }
}
