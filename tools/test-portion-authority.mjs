import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {PRODUCTS} from '../src/product-master-snapshot.js';
import {validateProductRecord} from '../src/product-authority.js';
test('ERP current source preserves full portion guidance without changing SKU identity',()=>{
  const map=new Map(PRODUCTS.map(p=>[p.id,p]));
  assert.ok(map.get('guilu-gao').usage.some(x=>x.includes('玻璃小彈珠')));
  assert.ok(map.get('guilu-drink-30').usage.some(x=>x.includes('選購 11 罐')&&x.includes('11 次')));
  const drink180=map.get('guilu-drink-180').usage;
  assert.ok(map.get('guilu-drink-180').storage.includes('開封後請儘速飲用完畢'));
  assert.ok(map.get('guilu-drink-30').storage.includes('開罐後請儘速飲用完畢'));
  for(const id of ['guilu-drink-30','guilu-drink-180']){
    const p=map.get(id);
    assert.ok(p.storage.length>=1);
    assert.ok(p.storage.every(line=>!p.usage.includes(line)));
  }
  assert.ok(drink180.some(x=>x.includes('選購 11 包')&&x.includes('11 天')));
  const unverifiedStorage=/(分[兩二2]次|22\s*次|隔夜|留到隔天)/;
  assert.doesNotMatch(drink180.join('\n'),unverifiedStorage);
  const draft=fs.readFileSync('docs/content-research/portion-guide-20261205.md','utf8');
  assert.doesNotMatch(draft.split('## 龜鹿飲180cc鋁袋')[1].split('## 鹿茸粉')[0],unverifiedStorage);
  assert.match(draft,/非建議食用量/);
  assert.ok(map.get('luerong-fen').usage.some(x=>x.includes('實際取用量')));
  const sandbox={window:{}};
  vm.runInNewContext(fs.readFileSync('assets/js/current-public-product-master.js','utf8'),sandbox);
  const actual=JSON.parse(JSON.stringify(sandbox.window.XJW_CURRENT_PUBLIC_PRODUCTS));
  for(const p of actual){assert.deepEqual(p.usage,map.get(p.id).usage);assert.deepEqual(p.storage,map.get(p.id).storage);}
  const mirror=JSON.parse(fs.readFileSync('assets/data/public-product-master-v20260820.json','utf8'));
  for(const p of mirror.products){assert.deepEqual(p.usage,map.get(p.id).usage);assert.deepEqual(p.storage,map.get(p.id).storage);}
});

test('actual ERP product editor accepts existing short usage and fills the optional new guidance only when blank',()=>{
  const handlers={};
  const context={
    window:{addEventListener(){}},location:{hash:'#products'},alert(){},
    document:{addEventListener(type,handler){handlers[type]=handler;},getElementById(){return null;},querySelectorAll(){return [];},documentElement:{}},
    MutationObserver:class{observe(){}},
    HTMLFormElement:class{},
    FormData:class{constructor(form){this.elements=form.elements;} get(field){return this.elements[field]?.value??null;}},
  };
  vm.runInNewContext(fs.readFileSync('assets/js/current-public-product-master.js','utf8'),context);
  const generated=JSON.parse(JSON.stringify(context.window.XJW_CURRENT_PUBLIC_PRODUCTS));
  const expectedShort={
    'guilu-gao':'食用時間可依個人使用習慣與作息時間安排',
    'guilu-drink-30':'每日 1～2 罐，可依個人需求調整；飲用時間可依個人使用習慣與作息時間安排',
    'guilu-drink-180':'每日一包；飲用時間可依個人使用習慣與作息時間安排',
    'luerong-fen':'',
  };
  vm.runInNewContext(fs.readFileSync('assets/js/product-authority-guard.js','utf8'),context);
  const input = value => ({value});
  for(const p of generated){
    const short=expectedShort[p.id];
    assert.equal(p.usagePrimary,short);
    const form=new context.HTMLFormElement();
    form.id='recordForm';
    const legacyUsage=short||'依習慣加入溫開水';
    form.elements={name:input(p.name),specification:input(p.spec),ingredients:input(''),usage:input(legacyUsage)};
    handlers.blur({target:{form}});
    assert.equal(form.elements.usage.value,legacyUsage);
    const submitEvent={
      target:form,
      preventDefault(){assert.fail('Existing short usage must not block saving: '+p.id);},
      stopImmediatePropagation(){assert.fail('Existing short usage must not block saving: '+p.id);},
    };
    handlers.submit(submitEvent);
    form.elements.usage.value='';
    handlers.blur({target:{form}});
    assert.equal(form.elements.usage.value.includes(p.usage.at(-1)),true);
    if(p.storage)assert.equal(form.elements.usage.value.includes(p.storage.at(-1)),true);
    handlers.submit(submitEvent);
  }
});

test('backend allows unrelated edits to pre-existing product records with short or optional guidance',()=>{
  for (const item of [
    {name:'龜鹿膏',specification:'100g／罐',usage:'食用時間可依個人使用習慣與作息時間安排'},
    {name:'龜鹿飲30cc玻璃罐',specification:'30cc／罐（小玻璃罐）',usage:'每日 1～2 罐，可依個人需求調整；飲用時間可依個人使用習慣與作息時間安排'},
    {name:'龜鹿飲180cc鋁袋',specification:'180cc／包（鋁袋）',usage:'每日一包；飲用時間可依個人使用習慣與作息時間安排'},
    {name:'鹿茸粉',specification:'75g／罐',usage:'依習慣加入溫開水'},
  ]) assert.deepEqual(validateProductRecord({...item,notes:'僅更新內部備註'}),[]);
  const powder=PRODUCTS.find(p=>p.id==='luerong-fen');
  assert.equal(powder.usagePrimary,undefined);
  assert.ok(powder.usage.some(line=>line.includes('依個人習慣及包裝標示')));
});

import {createHash} from 'node:crypto';
import {fetchMaster} from './sync-product-master.mjs';
const officialRaw='https://raw.githubusercontent.com/TS15825868/xianjiawei/main/public-product-master.json';
const officialContents='https://api.github.com/repos/TS15825868/xianjiawei/contents/public-product-master.json?ref=main';
const sampleMaster={authority:'user-confirmed-current',version:'isolated-test',productCount:4,products:['guilu-gao','guilu-drink-30','guilu-drink-180','luerong-fen'].map(id=>({id,usage:['可依個人需求調整']}))};
function contentsEnvelope(master=sampleMaster){
 const bytes=Buffer.from(JSON.stringify(master));
 return {type:'file',path:'public-product-master.json',name:'public-product-master.json',encoding:'base64',content:bytes.toString('base64').match(/.{1,60}/g).join('\n')+'\n',size:bytes.length,sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')};
}
function fakeMasterFetch(...steps){
 const calls=[];
 const fetchImpl=async(url,opts)=>{calls.push(url);assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');assert.ok(opts.signal);const step=steps.shift();if(step instanceof Error)throw step;if(!step)throw Error('unexpected extra fetch');return step;};
 return {calls,fetchImpl};
}
function readFake(fake,masterUrl=officialRaw){return fetchMaster({fetchImpl:fake.fetchImpl,masterUrl,masterFile:null});}
test('raw official 503 reads exact GitHub REST main file, and valid raw needs no second request',async()=>{
 const fake=fakeMasterFetch(new Response('',{status:503}),Response.json(contentsEnvelope()));
 assert.deepEqual(await readFake(fake),sampleMaster);assert.deepEqual(fake.calls,[officialRaw,officialContents]);
 const raw=fakeMasterFetch(Response.json(sampleMaster));assert.deepEqual(await readFake(raw),sampleMaster);assert.deepEqual(raw.calls,[officialRaw]);
 const transient=fakeMasterFetch(new TypeError('network outage'),Response.json(contentsEnvelope()));
 assert.deepEqual(await readFake(transient),sampleMaster);assert.deepEqual(transient.calls,[officialRaw,officialContents]);
});
test('official raw and REST failures stop; no fallback for nontransient 404 or custom authority source',async()=>{
 const unavailable=fakeMasterFetch(new Response('',{status:503}),new Response('',{status:503}));
 await assert.rejects(readFake(unavailable),/raw 503，官方 REST HTTP 503/);assert.deepEqual(unavailable.calls,[officialRaw,officialContents]);
 const missing=fakeMasterFetch(new Response('',{status:404}));await assert.rejects(readFake(missing),/HTTP 404/);assert.deepEqual(missing.calls,[officialRaw]);
 const custom='https://example.invalid/master.json';
 const wrong=fakeMasterFetch(new Response('',{status:503}));await assert.rejects(readFake(wrong,custom),/HTTP 503/);assert.deepEqual(wrong.calls,[custom]);
});
test('REST fallback fails closed on malformed envelope, base64, byte size, SHA and product authority',async()=>{
 const bad=[
  {...contentsEnvelope(),path:'other.json'}, {...contentsEnvelope(),encoding:'none'}, {...contentsEnvelope(),content:'not+base64!'},
  {...contentsEnvelope(),size:1}, {...contentsEnvelope(),sha:'0'.repeat(40)}, contentsEnvelope({...sampleMaster,authority:'stale'}),
  contentsEnvelope({...sampleMaster,products:sampleMaster.products.slice(0,3)}),
 ];
 for(const envelope of bad){
  const fake=fakeMasterFetch(new Response('',{status:503}),Response.json(envelope));
  await assert.rejects(readFake(fake));assert.deepEqual(fake.calls,[officialRaw,officialContents]);
 }
 const malformedRaw=fakeMasterFetch(Response.json({...sampleMaster,authority:'stale'}));
 await assert.rejects(readFake(malformedRaw),/authority/);assert.deepEqual(malformedRaw.calls,[officialRaw]);
});
