// 人工转录 2026-12-22 的截图。仅重放图中可见的字段，不模拟账号、运费或下单。
import { choose, matches, parsePrice, yuan } from '../../skills/spendwise/scripts/offers.mjs'

const target = 'U27U3XD'
const kinds = { page: '页面标价', estimate: '按优惠推算', conditional: '附条件报价' }

function quote(shop, site, selection, block, main = '') {
  if (selection && !matches(selection, target)) throw new Error(shop + '的所选型号不符')
  const offer = parsePrice(site, block, main)
  if (offer.review || !Number.isSafeInteger(offer.price)) {
    throw new Error(shop + '需要复核，' + (offer.review || '未读到价格'))
  }
  const labels = [kinds[offer.kind], ...offer.conditions]
  if (!selection) labels.push('仅复算优惠，截图未显示型号')
  console.log(shop, yuan(offer.price) + ' 元', labels.join('，'))
  return offer.price
}

console.log('AOC', target, '· 历史截图复算')
const flagship = quote('天猫旗舰店', 'tmall', 'U27U3XD 【IPS|4K144Hz双模1K288Hz|Type C90W|自动方向感应】',
  '¥2799\n已享受：\n超级立减450元\n立减200元')
const taobao = quote('淘宝红绿灯数码馆', 'taobao', 'AOC U27U3XD 4K Type-C 90W 288Hz 原厂 原封', '¥2088')
const official = quote('京东官方旗舰店', 'jd', '4K144Hz双模288Hz U27U3XD', '¥2099', '¥2099')
quote('京东品牌旗舰店', 'jd', '4K144Hz双模288Hz U27U3XD', '¥2099', '¥2099')
const subsidized = quote('京东自营', 'jd', null,
  '¥1998.9 补贴领后价 ¥2221 补贴价\n已享受：\n政府补贴｜领后减¥222.1', '¥1998.9')
quote('天猫众翔数码专营店', 'tmall', 'U27U3XD',
  '¥3499\n已享受：\n官方立减15%省525元\n限时立减354.59元\n领政府补贴省392.91')

console.log('天猫旗舰店 − 淘宝', yuan(flagship - taobao), '元')
console.log('京东官方旗舰店 − 淘宝', yuan(official - taobao), '元')
console.log('天猫旗舰店 − 京东自营补贴领后价', yuan(flagship - subsidized), '元')

for (const [shop, options] of [
  ['淘宝另一商品页', [{ label: 'U27U3D 4k60hz' }, { label: 'U27U3XD 4K144HZ双模', disabled: true }]],
  ['京东电竞主机店', [{ label: 'U27U3XD/4K专业设计TypeC90W', disabled: true }]]
]) {
  const result = choose(options, target)
  console.log(shop, result.excluded ?? result.review ?? result.option.label)
}
