import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const guideSource=read('assets/js/product-ingredient-guide.js');
const app=read('assets/js/internal-app.js');
const html=read('erp.html');

test('ERP scripts and build include the ingredient reference',()=>{
  const guide=html.indexOf('/assets/js/product-ingredient-guide.js?');
  assert.ok(guide>=0&&guide<html.indexOf('/assets/js/internal-app.js?'));
  const pkg=JSON.parse(read('package.json'));
  assert.match(pkg.scripts['build:static'],/cp assets\/js\/product-ingredient-guide\.js dist\/assets\/js\/product-ingredient-guide\.js/);
  const config=JSON.parse(read('config/official-products.json'));
  assert.equal(config.ingredientEducationPolicy.internalGuide,'erp.html#products');
  assert.deepEqual(config.currentSupplyPolicy.retiredSelfProducedProductIds,['guilu-jiao','guilu-tangkuai']);
});

test('actual ERP products entrypoint renders and searches the read-only reference',async()=>{
  const nodes=new Map(),requests=[];
  const node=(key)=>{
    if(!nodes.has(key))nodes.set(key,{style:{},value:'',innerHTML:'',handlers:{},dataset:{},setAttribute(){},addEventListener(type,fn){this.handlers[type]=fn;},insertAdjacentHTML(_,value){this.innerHTML+=value;}});
    return nodes.get(key);
  };
  const ctx=vm.createContext({
    window:{addEventListener(){}},location:{hash:'#products'},FormData,AbortController,Response,
    setTimeout,clearTimeout,console,XJWCustomerGrowth:{fields:{}},
    document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){},createElement:()=>node('new'),body:{appendChild(){}}},
    async fetch(url,options){
      requests.push([url,options.method||'GET']);
      return Response.json(url==='/api/me'?{role:'owner'}:{items:[]});
    }
  });
  vm.runInContext(guideSource,ctx);
  await vm.runInContext(app,ctx);
  assert.match(node('#listRoot').innerHTML,/成分用途查詢/);
  for(const path of ['ingredients.html#ingredient-role-guide','hanfang-baike.html#complete-ingredient-index']){
    assert.ok(node('#listRoot').innerHTML.includes('href="https://ts15825868.github.io/xianjiawei/'+path+'"'));
  }
  const list=node('#ingredientGuideList');
  assert.equal((list.innerHTML.match(/data-ingredient-product=/g)||[]).length,11);
  assert.equal((list.innerHTML.match(/data-ingredient-variant=/g)||[]).length,6);
  assert.doesNotMatch(list.innerHTML,/data-ingredient-product="(?:qixuan|guilu-jiao|guilu-tangkuai)"/);
  const input=node('#ingredientGuideFilter');
  input.value='鯊魚軟骨素'; input.handlers.input();
  assert.equal((list.innerHTML.match(/data-ingredient-product=/g)||[]).length,2);
  assert.match(list.innerHTML,/二珍寶/);
  assert.match(list.innerHTML,/四珍寶/);
  assert.match(list.innerHTML,/與純龜鹿膠分開/);
  assert.doesNotMatch(list.innerHTML,/龜鹿活力飲/);
  input.value='葡萄糖胺'; input.handlers.input();
  assert.equal((list.innerHTML.match(/data-ingredient-product=/g)||[]).length,3);
  input.value='玫瑰果茶'; input.handlers.input();
  assert.equal((list.innerHTML.match(/data-ingredient-variant=/g)||[]).length,1);
  assert.match(list.innerHTML,/data-ingredient-product="danshen-tea-collection" open/);
  input.value='<img onerror=alert(1)>'; input.handlers.input();
  assert.equal(list.innerHTML,'<p>找不到符合的商品或成分。</p>');
  assert.deepEqual(requests,[['/api/modules/products','GET'],['/api/me','GET']]);
});
