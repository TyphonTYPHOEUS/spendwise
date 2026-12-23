// All baskets and amounts are synthetic. These tests make no network requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { auditCart } from '../skills/spendwise/scripts/cart.mjs'

const current = {items:[{unit:'79',qty:2},{line:'31'},{unit:'51',qty:1,selected:false}],
  shipping:'0',fees:'0',extraDiscount:'0',shown:'189.00'}
const alternative = {...current,items:[...current.items,{line:'15'}],extraDiscount:'20',shown:'184'}
test('checked unit prices are extended once and already-discounted lines are counted once',()=>{
  const result = auditCart({current})
  assert.equal(result.current.checked,2)
  assert.deepEqual(result.current.lines,['158.00','31.00',null])
  assert.equal(result.current.total,'189.00')
  assert.equal(result.alternativeMinusCurrent,undefined)
})
test('reprice the whole basket after adding an item, including changes in postage',()=>{
  for(const [shipping,shown,difference] of [['0','184','-5.00'],['5','189','0.00'],['8','192','3.00']]) {
    const result = auditCart({current,alternative:{...alternative,shipping,shown}})
    assert.equal(result.alternativeMinusCurrent,difference)
  }
})
test('dropping a line can forfeit a discount, and fees and cents matter',()=>{
  const a={...current,items:[{line:'99.99'},{line:'0.02'}],fees:'5.00',extraDiscount:'10.00',shown:'95.01'}
  const b={...a,items:[{line:'99.99'}],extraDiscount:'0',shown:'104.99'}
  const result=auditCart({current:a,alternative:b})
  assert.equal(result.alternativeMinusCurrent,'9.98')
  assert.equal(auditCart({current:{...current,items:[{unit:0.1,qty:3}],shown:'0.30'}}).current.total,'0.30')
})
test('unknown charges, quantity or price never become zero and cannot yield a saving',()=>{
  for(const patch of [{shipping:null},{fees:null},{extraDiscount:null},{items:[{unit:'98'}]},
      {items:[{unit:null,qty:1}]},{items:[{line:null}]}]){
    const result=auditCart({current:{...current,...patch},alternative})
    assert.equal(result.current.status,'incomplete')
    assert.ok(result.current.missing.length)
    assert.equal(result.current.total,undefined)
    assert.equal(result.alternativeMinusCurrent,undefined)
  }
})
test('no comparison when the displayed payment conflicts or a discount is counted twice',()=>{
  for(const patch of [{extraDiscount:'20'},{shown:'189.01'},{extraDiscount:'200'}]){
    const result=auditCart({current:{...current,...patch},alternative})
    assert.equal(result.current.status,'review')
    assert.equal(result.current.total,undefined)
    assert.equal(result.alternativeMinusCurrent,undefined)
  }
})
test('invalid line types, unselected-only carts and additional fields are rejected',()=>{
  for(const item of [null,1,{unit:'10',qty:1,line:'10'},{qty:3,line:'50'},{unit:'11',qty:-1},
      {unit:'5',qty:2.5},{unit:'7',qty:1000},{line:'0.009'},{line:'5',selected:'yes'},
      {selected:false},{line:'99',address:'sample'},{line:[25]},{line:true}]){
    assert.throws(()=>auditCart({current:{...current,items:[item]}}))
  }
  for(const input of [null,[],{current,notes:'sample'},{current:{...current,items:[]}},
    {current:{...current,shipping:'-1'}},{current:{...current,extraDiscount:'query'}}]){
    assert.throws(()=>auditCart(input))
  }
})
test('CLI accepts numeric JSON on stdin and omits input from errors',()=>{
  const cli=fileURLToPath(new URL('../skills/spendwise/scripts/cart.mjs',import.meta.url))
  const call=(input,args=[])=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',input})
  const good=call(JSON.stringify({current,alternative}))
  assert.equal(good.status,0)
  assert.equal(JSON.parse(good.stdout).alternativeMinusCurrent,'-5.00')
  const windows=call('\uFEFF'+JSON.stringify({current})+'\r\n')
  assert.equal(JSON.parse(windows.stdout).current.total,'189.00')
  for(const bad of [call('sample-private'),call(JSON.stringify({current,token:'sample-private'})),
    call(' '.repeat(16385)+JSON.stringify({current})),call('', ['sample-private'])]){
    assert.equal(bad.status,2)
    assert.equal(JSON.parse(bad.stdout).status,'invalid_input')
    assert.doesNotMatch(bad.stdout+bad.stderr,/sample-private|Stack|Error/)
  }
})

test('the image exercise replaces the coupon and excludes the unchecked product',()=>{
  const items=[{unit:'72.90',qty:2},{line:'41.20'},{unit:'98',qty:1,selected:false}]
  const r=auditCart({
    current:{items,shipping:'6',fees:'0',extraDiscount:'10',shown:'183'},
    alternative:{items:[...items,{line:'15'}],shipping:'13',fees:'0',extraDiscount:'30'}
  })
  assert.equal(r.current.subtotal,'187.00')
  assert.equal(r.current.total,'183.00')
  assert.equal(r.alternative.subtotal,'202.00')
  assert.equal(r.alternative.total,'185.00')
  assert.equal(r.alternativeMinusCurrent,'2.00')
})

test('integer-cent differences remain exact for large quantities and sub-yuan changes',()=>{
  const a={items:[{unit:'9999999.99',qty:999}],shipping:'0.01',fees:'0',extraDiscount:'0'}
  const r=auditCart({current:a,alternative:{...a,shipping:'0',extraDiscount:'0.01'}})
  assert.equal(r.current.total,'9989999990.02')
  assert.equal(r.alternativeMinusCurrent,'-0.02')
})
