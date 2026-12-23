// Serialized into the browser. Return only public offer fields, never a page dump.
export function gate() {
  const visible = s => [...document.querySelectorAll(s)].some(e => {
    const r = e.getBoundingClientRect()
    if (!r.height || !r.width || e.closest('[hidden],[aria-hidden="true"]')) return false
    return typeof e.checkVisibility === 'function' ?
      e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) : getComputedStyle(e).visibility !== 'hidden'
  })
  if (/^(?:passport|login|auth)\./.test(location.hostname) || /登录|登陆/.test(document.title) ||
      visible('iframe[src*="login.taobao.com"],iframe[src*="passport.jd.com"],.login-dialog')) return 'login'
  if (/^(?:verify|captcha|sec|safe)\./.test(location.hostname) || /安全验证|滑块验证|验证码|访问验证|风险验证|访问受限|请完成验证/.test(document.title) ||
      visible('iframe[src*="captcha"],#nocaptcha,#J_MIDDLEWARE_FRAME_WIDGET,.JDJRV-wrap,#baxia-dialog-content')) return 'verification'
  return null
}

export function loaded({ search, jd }) {
  if (/登录|登陆|验证|访问受限/.test(document.title) || /^(?:passport|login|auth|verify|captcha|sec|safe)\./.test(location.hostname)) return true
  const selector = search ? (jd ? '.plugin_goodsCardWrapper[data-sku]' : 'a[href*="item.htm"]')
    : (jd ? '.product-price--main' : '[class*="valueItem--"]')
  const nodes = [...document.querySelectorAll(selector)].filter(e => e.getBoundingClientRect().height > 0)
  if (search) return nodes.some(e => /[￥¥]\s*\d/.test(e.innerText))
  return jd ? nodes.some(e => /[￥¥]\s*\d/.test(e.innerText)) && !!document.querySelector('.specification-item-sku')
    : nodes.length && !!document.querySelector('[class*="block2--"]')
}

export function searchCards({ model, jd }) {
  if (location.protocol !== 'https:' || location.hostname !== (jd ? 'search.jd.com' : 's.taobao.com')) return null
  const selector = jd ? '.plugin_goodsCardWrapper[data-sku]' : 'a[href*="item.htm"]'
  const cards = []
  for (const el of document.querySelectorAll(selector)) {
    if (!el.getBoundingClientRect().height) continue
    const lines = el.innerText.split('\n').map(s => s.trim()).filter(Boolean)
    const title = lines.find(t => t.normalize('NFKC').replace(/\s+/g,' ').toUpperCase().includes(model.toUpperCase()))
    if (!title || title.length > 240) continue
    let site = 'jd', id = el.dataset.sku
    if (!jd) {
      const url = new URL(el.href)
      if (url.pathname !== '/item.htm' || !['detail.tmall.com','item.taobao.com'].includes(url.hostname)) continue
      site = url.hostname === 'detail.tmall.com' ? 'tmall' : 'taobao'
      id = url.searchParams.get('id')
    }
    if (!/^\d{6,18}$/.test(id)) continue
    const shop = lines.at(-1) || ''
    const priceText = (jd && el.querySelector('[class*="_price_"]')?.innerText) || el.innerText
    const price = priceText.match(/(?:^|\n)\s*[¥￥]\s*(?:[1-9]\d{0,2}(?:[,，]\d{3}){1,2}|\d{1,7})(?:\s*\.\s*\d{1,2})?(?!\d|\s*[.,，]\s*[\d.,，])/)?.[0]?.trim()
    const promo = /补贴|国补/.test(el.innerText) ? '补贴' : /优惠后|券后|领后价|折后/.test(el.innerText) ? '优惠' : null
    cards.push({ site, id, title, price, promo, used: /成新|二手|翻新|展示机|已拆封|非全新/.test(el.innerText),
      shop: shop.length <= 42 && !/[¥￥@]|https?:|[0-9]{7}|好评|人付款|退货|包邮/.test(shop) ? shop : '' })
    if (cards.length >= 60) break
  }
  return cards
}

export function detailView() {
  const {hostname, pathname, protocol} = location
  const site = ({'item.jd.com':'jd','item.taobao.com':'taobao','detail.tmall.com':'tmall'})[hostname]
  const jd = site === 'jd', url = new URL(location.href)
  const id = jd ? pathname.match(/^\/(\d{6,18})\.html$/)?.[1] : url.searchParams.get('id')
  if (!site || protocol !== 'https:' || !/^\d{6,18}$/.test(id) || (!jd && pathname !== '/item.htm')) return {}
  const sku = jd ? id : url.searchParams.get('skuId')
  const visible = el => !!el.getBoundingClientRect().height && getComputedStyle(el).visibility !== 'hidden'
  const many = selector => [...document.querySelectorAll(selector)].filter(visible)
  const text = el => el?.innerText?.trim() || ''
  const first = selector => text(many(selector)[0])
  const clean = (s, max) => s.length <= max && !/https?:|@|[0-9]{9}|收货|配送至|街道|手机号|订单号/.test(s) ? s : ''
  const title = clean(first(jd ? '.sku-title-name' : '[class*="mainTitle--"]'), 240)
  const shop = clean(first(jd ? '.top-name' : '[class*="shopName--"]'), 42)
  const selector = jd ? '.specification-item-sku' : '[class*="valueItem--"]'
  const groups = new Map(), options = []
  let folded = false
  for (const [index, el] of [...document.querySelectorAll(selector)].entries()) {
    if (!visible(el)) continue
    const value = text(el)
    if (el.classList.contains('specification-item-nostock--toggle')) {
      folded = value === '查看无货商品'
      continue
    }
    const label = clean(value.split('\n')[0].trim(), 156)
    const picked = jd ? el.classList.contains('specification-item-sku--selected') : el.className.includes('isSelected')
    const disabled = /--lack|isDisabled|--disabled/.test(el.className) || /无货|售罄|缺货|已下架/.test(value) ||
      el.getAttribute('aria-disabled') === 'true' || getComputedStyle(el).cursor === 'not-allowed'
    const safe = !!label && el.tagName === 'DIV' && !el.closest('a,button,form,[role=link]') &&
      !el.querySelector('a,button,input,form') && !/购买|加购|购物车|领券|支付|咨询客服|下单|登录|立即领取/.test(value)
    if (!groups.has(el.parentElement)) groups.set(el.parentElement, [])
    const opt = { index, label, picked, disabled, safe }
    groups.get(el.parentElement).push(opt)
    options.push(opt)
  }
  const picked = options.filter(o => o.picked)
  const complete = groups.size > 0 && [...groups.values()].every(g => g.filter(o => o.picked && o.label).length === 1)
  const block = many(jd ? '.page-right-sticky-floor' : '[class*="block2--"]').map(text).find(s => /[¥￥]\s*\d/.test(s)) || ''
  const main = jd ? first('.product-price--main') : ''
  const qty = many(jd ? 'input.pc-component-stepper__input' : 'input[class*="countValue--"]')[0]?.value
  const stockText = first(jd ? '.logistics-stock,.stock-state,.stock-status' : '[class*="quantityTip--"]')
  const buy = many(jd ? '.first-row' : '[class*="leftButtons--"] [class*="btn--"]')
  const canBuy = buy.some(e => /^(立即购买|加入购物车|领补贴购买)$/.test(text(e)) &&
    !/disabled|unavailable|forbid/i.test(e.className + ' ' + e.parentElement.className) &&
    !e.closest('[disabled],[aria-disabled=true]') && getComputedStyle(e).pointerEvents !== 'none')
  const noStock = picked.some(o => o.disabled) || /无货|缺货|售罄|下架|库存不足/.test(stockText.replace('即将售罄','')) ||
    buy.some(e => /到货通知|无货|下架|售罄|缺货/.test(text(e)))
  const stock = noStock ? '无货' : /有货|库存\s*[1-9]/.test(stockText) ? '有货' :
    /即将售罄|库存紧张|仅剩/.test(stockText) ? '库存紧张' : canBuy ? '可购买' : '未知'
  const shipping = first(jd ? '.logistics-address-postage .tips-trigger' : '[class*="freight--"]') ||
    (jd && many('.pay-right-text,.service-support-tag-item--link').some(el => text(el) === '包邮') ? '包邮' : '')
  const badge = jd ? '' : first('[class*="headStripText--"]')
  const promo = /补贴|国补/.test(badge) ? '补贴' : /券|红包/.test(badge) ? '领券' : null
  const extra = /预售|订金|尾款|必选服务|强制安装|另收|另付|另计|加价购/.test([title, block, ...picked.map(o=>o.label)].join(' '))
  return { site, id, promo, sku: /^\d{6,18}$/.test(sku) ? sku : null, title, shop, options, folded, complete,
    selected: picked.map(o => o.label), disabled: picked.some(o => o.disabled), qty: /^\d{1,3}$/.test(qty) ? Number(qty) : null,
    block: block.length <= 450 ? block : '', main: main.slice(0,36), stock, shipping: clean(shipping,36), extra }
}

// Wait for the click to select a particular label AND commit the corresponding SKU.
export function selectionChanged({ jd, label, oldSKU }) {
  if (/登录|验证/.test(document.title)) return true
  const sku = jd ? location.pathname.match(/^\/(\d+)\.html$/)?.[1] : new URL(location.href).searchParams.get('skuId')
  if (!sku || sku === oldSKU) return false
  const selector = jd ? '.specification-item-sku--selected' : '[class*="valueItem--"][class*="isSelected"]'
  return [...document.querySelectorAll(selector)].some(el => el.getBoundingClientRect().height &&
    el.innerText.trim().split('\n')[0].trim() === label)
}

// Price and promotion text can settle after skuId changes. Observe just the offer panels.
export function priceSettled() {
  const selector = '.page-right-sticky-floor,.product-price--main,[class*="block2--"],[class*="freight--"],.logistics-address-postage,[class*="quantityTip--"]'
  const panels = [...document.querySelectorAll(selector)].filter(e => e.getBoundingClientRect().height)
  if (!panels.length) return false
  return new Promise(resolve => {
    let quiet, deadline
    const finish = stable => {
      observer.disconnect()
      clearTimeout(quiet)
      clearTimeout(deadline)
      resolve(stable)
    }
    const changed = () => {
      clearTimeout(quiet)
      quiet = setTimeout(() => finish(panels.every(p => p.isConnected)), 450)
    }
    const observer = new MutationObserver(changed)
    for (const panel of panels) observer.observe(panel, { subtree: true, characterData: true, childList: true })
    deadline = setTimeout(() => finish(false), 4000)
    changed()
  })
}
