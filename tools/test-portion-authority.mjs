import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {PRODUCTS} from '../src/product-master-snapshot.js';
test('ERP current source preserves full portion guidance without changing SKU identity',()=>{
  const map=new Map(PRODUCTS.map(p=>[p.id,p]));
  assert.ok(map.get('guilu-gao').usage.some(x=>x.includes('玻璃小彈珠')));
  assert.ok(map.get('guilu-drink-30').usage.some(x=>x.includes('11次')));
  assert.ok(map.get('guilu-drink-180').usage.some(x=>x.includes('當日分兩次')&&x.includes('儘速')));
  assert.ok(map.get('luerong-fen').usage.some(x=>x.includes('實際取用量')));
  const sandbox={window:{}};
  vm.runInNewContext(fs.readFileSync('assets/js/current-public-product-master.js','utf8'),sandbox);
  const actual=JSON.parse(JSON.stringify(sandbox.window.XJW_CURRENT_PUBLIC_PRODUCTS));
  for(const p of actual)assert.deepEqual(p.usage,map.get(p.id).usage);
  const mirror=JSON.parse(fs.readFileSync('assets/data/public-product-master-v20260820.json','utf8'));
  for(const p of mirror.products)assert.deepEqual(p.usage,map.get(p.id).usage);
});
