import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html = readFileSync(new URL('../social-support.html', import.meta.url), 'utf8');
const script = html.match(/<script id="social-reply-shortcuts-script">([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, 'reply script is present');
const cards = Array.from(html.matchAll(/<button type="button" data-reply-intent="([^"]+)" aria-pressed="false">/g), m => m[1]);

function element(value='', data={}) {
 const handlers = {};
 return {value,dataset:data,textContent:'',disabled:false,hidden:false,focused:false,aria:{},focus(){this.focused=true;},
  addEventListener:(type,handler)=>{handlers[type]=handler;},
  setAttribute(name,v){this.aria[name]=v;},
  fire(type,event){return handlers[type]?.(event);}
 };
}
function setup(channel='facebookComment', deferred=false) {
 const fields={
  'reply-channel':element(channel),'reply-intent':element('product'),
  'reply-draft':element(),'reply-copy':element(),'reply-note':element(),'reply-keyword':element(),'reply-keyword-tip':element(),'reply-keyword-clear':element()
 };
 const buttons=cards.map(id=>element('',{replyIntent:id}));
 let writes=[], pending=[];
 const document={getElementById:id=>fields[id],querySelectorAll:s=>{assert.equal(s,'[data-reply-intent]');return buttons;}};
 const navigator={clipboard:{writeText:async text=>{writes.push(text);if(deferred)await new Promise((resolve,reject)=>pending.push({resolve,reject}));}}};
 runInNewContext(script,{document,navigator});
 return {fields,buttons,writes,pending};
}

test('original ten and three new cards are unique, semantically buttons and retain the complete selector',()=>{
 assert.equal(cards.length,13);
 assert.equal(new Set(cards).size,13);
 assert.deepEqual(cards,['product','purchase','orderDelivery','pasteUsage','blockUsage','potUsage','trial','selection','storage','partner','refund','health','unknown']);
 for(const id of cards)assert.match(html,new RegExp('<option value="'+id+'">'));
 assert.match(html,/role="group" aria-label="常用回覆情境"/);
 assert.match(html,/role="group" aria-label="需人工確認情境"/);
});

test('quick cards and regular selector produce identical drafts for all five channels',()=>{
 for (const c of ['facebookComment','facebookDirect','instagramComment','instagramDirect','threadsReply']) {
  for (const id of cards) {
   const via=setup(c), direct=setup(c);
   via.buttons.find(b=>b.dataset.replyIntent===id).fire('click');
   direct.fields['reply-intent'].value=id;
   direct.fields['reply-intent'].fire('change');
   assert.equal(via.fields['reply-intent'].value,id);
   assert.equal(via.fields['reply-draft'].textContent,direct.fields['reply-draft'].textContent);
   assert.equal(via.fields['reply-note'].textContent,direct.fields['reply-note'].textContent);
   assert.equal(via.fields['reply-copy'].disabled,['refund','health','unknown'].includes(id));
   assert.deepEqual(via.buttons.filter(b=>b.aria['aria-pressed']==='true').map(b=>b.dataset.replyIntent),[id]);
   assert.equal(via.writes.length,0,'selecting a card never copies or sends');
  }
 }
});

test('manual-only situations select the visible manual card and never copy',async ()=>{
 const {fields,buttons,writes}=setup();
 for (const id of ['refund','health','unknown']) {
  fields['reply-intent'].value=id;
  fields['reply-intent'].fire('change');
  assert.deepEqual(buttons.filter(b=>b.aria['aria-pressed']==='true').map(b=>b.dataset.replyIntent),[id]);
  assert.equal(fields['reply-copy'].disabled,true);
  await fields['reply-copy'].fire('click');
 }
 assert.equal(writes.length,0);
});

test('changing channel updates preview while retaining correct card; copy still explicit',async ()=>{
 const {fields,buttons,writes}=setup();
 assert.equal(buttons[0].aria['aria-pressed'],'true');
 buttons.find(b=>b.dataset.replyIntent==='pasteUsage').fire('click');
 fields['reply-channel'].value='instagramDirect';
 fields['reply-channel'].fire('change');
 assert.equal(buttons.find(b=>b.dataset.replyIntent==='pasteUsage').aria['aria-pressed'],'true');
 assert.match(fields['reply-draft'].textContent,/可用仙加味官方 LINE/);
 assert.equal(writes.length,0);
 await fields['reply-copy'].fire('click');
 assert.deepEqual(writes,[fields['reply-draft'].textContent]);
 assert.match(fields['reply-note'].textContent,/尚未發送/);
});

const factsScript=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(factsScript,'formal product draft script is present');
function setupFacts(){
 const fields={product:element('guilu-gao'),topic:element('ingredients'),result:element(),status:element(),generate:element(),copy:element(),'check-ai-ops':element(),'ai-ops-status':element(),'ai-ops-summary':element(),'load-line-handoffs':element(),'prev-line-handoffs':element(),'next-line-handoffs':element(),'line-handoff-status':element(),'line-handoff-list':element()};
 const requests=[],writes=[];
 const document={getElementById:id=>fields[id]};
 const fetch=(url,args)=>new Promise(resolve=>requests.push({url,args,resolve}));
 const navigator={clipboard:{writeText:async text=>writes.push(text)}};
 runInNewContext(factsScript,{document,navigator,fetch});
 return {fields,requests,writes};
}
const factsSuccess=reply=>({ok:true,json:async()=>({ok:true,sent:false,humanReviewRequired:true,reply})});
test('switching product during formal draft request discards late success, never copies stale reply',async()=>{
 const {fields,requests,writes}=setupFacts();
 const pending=fields.generate.fire('click');
 fields.product.value='luerong-fen';fields.product.fire('change');
 requests[0].resolve(factsSuccess('龜鹿膏成分測試'));
 await pending;
 assert.match(fields.result.textContent,/重新取得草稿/);
 assert.equal(fields.copy.disabled,true);
 await fields.copy.fire('click');
 assert.equal(writes.length,0);
 const next=fields.generate.fire('click');
 assert.equal(JSON.parse(requests[1].args.body).productId,'luerong-fen');
 requests[1].resolve(factsSuccess('鹿茸粉成分測試'));
 await next;
 assert.equal(fields.copy.disabled,false);
 await fields.copy.fire('click');
 assert.deepEqual(writes,['鹿茸粉成分測試']);
});
test('switching question away then back invalidates late failure and success',async()=>{
 for(const response of [factsSuccess('舊成分草稿'),{ok:false,status:503,json:async()=>({ok:false})}]){
  const {fields,requests,writes}=setupFacts();
  const pending=fields.generate.fire('click');
  fields.topic.value='specification';fields.topic.fire('change');
  fields.topic.value='ingredients';fields.topic.fire('change');
  requests[0].resolve(response);
  await pending;
  assert.match(fields.result.textContent,/重新取得草稿/);
  assert.equal(fields.status.textContent,'');
  assert.equal(fields.copy.disabled,true);
  assert.equal(fields.generate.disabled,false);
  await fields.copy.fire('click');
  assert.deepEqual(writes,[]);
 }
});

test('late clipboard completion preserves manual-only handoff and current channel warnings',async()=>{
 for(const reject of [false,true]) for(const id of ['refund','health','unknown','purchase']){
  const {fields,pending,writes}=setup('facebookComment',true);
  const started=fields['reply-copy'].fire('click');
  assert.equal(writes.length,1);
  fields['reply-intent'].value=id;
  fields['reply-intent'].fire('change');
  fields['reply-channel'].value='instagramDirect';
  fields['reply-channel'].fire('change');
  const expected=fields['reply-note'].textContent;
  if(reject)pending[0].reject(Error('clipboard denied'));else pending[0].resolve();
  await started;
  assert.equal(fields['reply-note'].textContent,expected);
  assert.equal(fields['reply-copy'].disabled,id!=='purchase');
  if(id!=='purchase')assert.match(expected,/請勿貼上先前情境/);
 }
});
test('same selection copy retains its review warning, and away-back invalidates late status',async()=>{
 const {fields,pending}=setup('threadsReply',true);
 const warning=fields['reply-note'].textContent;
 const first=fields['reply-copy'].fire('click');
 pending[0].resolve();await first;
 assert.ok(fields['reply-note'].textContent.startsWith(warning));
 assert.match(fields['reply-note'].textContent,/尚未發送/);
 const next=fields['reply-copy'].fire('click');
 fields['reply-intent'].value='health';fields['reply-intent'].fire('change');
 fields['reply-intent'].value='product';fields['reply-intent'].fire('change');
 pending[1].resolve();await next;
 assert.equal(fields['reply-note'].textContent,warning);
});

test('order delivery reply distinguishes public and private, without promising a date or soliciting sensitive details',async()=>{
 for(const channel of ['facebookComment','instagramComment','threadsReply','facebookDirect','instagramDirect']){
  const {fields,buttons,writes}=setup(channel);
  buttons.find(b=>b.dataset.replyIntent==='orderDelivery').fire('click');
  const reply=fields['reply-draft'].textContent;
  assert.match(reply,/協助確認|協助查詢/);
  assert.doesNotMatch(reply,/已出貨|已付款|保證|NT\$|訂單編號|電話|地址|付款帳號/);
  if(channel.endsWith('Direct')){
    assert.match(reply,/直接在此私訊/);
    assert.doesNotMatch(reply,/https:\/\//);
  }else{
    assert.match(reply,/官方 LINE 私訊/);
    assert.match(reply,/請勿在公開留言提供個人資料/);
  }
  assert.equal(writes.length,0);
  await fields['reply-copy'].fire('click');
  assert.deepEqual(writes,[reply]);
  assert.match(fields['reply-note'].textContent,/尚未發送/);
 }
});

test('short keywords select useful cards; ambiguous and sensitive topics fail closed',async()=>{
 const {fields,buttons,writes}=setup();
 for(const [query,id] of [['試喝','trial'],['冷藏','storage'],['多少錢？','purchase'],['第一次怎麼選','selection'],['龜鹿膏搭配雞湯','pasteUsage'],['四珍寶煮湯','blockUsage'],['怎麼煮？','potUsage'],['運費','orderDelivery'],['龜鹿飲','product'],['試喝及運費','unknown'],['付款帳號','refund'],['試喝、用藥','health'],['不知道','unknown'],['','unknown']]){
  fields['reply-keyword'].value=query;fields['reply-keyword'].fire('input');
  assert.equal(fields['reply-intent'].value,id,query);
  assert.equal(buttons.find(b=>b.dataset.replyIntent===id).aria['aria-pressed'],'true');
  assert.equal(fields['reply-copy'].disabled,['health','unknown','refund'].includes(id));
  assert.equal(writes.length,0);
 }
 buttons.find(b=>b.dataset.replyIntent==='trial').fire('click');
 assert.equal(fields['reply-keyword'].value,'');
 assert.match(fields['reply-draft'].textContent,/30cc 玻璃罐.*trial.html.*申請試喝/);
 await fields['reply-copy'].fire('click');assert.equal(writes.length,1);
});

 test('compound search filters existing cards, stays manual until choosing and restores all safely',async()=>{
  const {fields,buttons,writes}=setup();
  const search=fields['reply-keyword'],copy=fields['reply-copy'];
  const visible=()=>buttons.filter(b=>!b.hidden).map(b=>b.dataset.replyIntent);
  for(const [q,expected] of [['試喝運費',['orderDelivery','trial','unknown']],['龜鹿膏四珍寶煮湯',['pasteUsage','blockUsage','unknown']],['喝',['trial','storage','unknown']],['龜鹿膏價格怎麼煮',['purchase','pasteUsage','unknown']],['成分價格',['product','purchase','unknown']]]){
   search.value=q;search.fire('input');
   assert.deepEqual(visible(),expected);assert.equal(fields['reply-intent'].value,'unknown');assert.equal(copy.disabled,true);
   await copy.fire('click');assert.equal(writes.length,0);assert.match(fields['reply-keyword-tip'].textContent,/找到 2 個可能情境/);
  }
  search.value='試喝運費';search.fire('input');buttons.find(b=>b.dataset.replyIntent==='trial').fire('click');
  assert.equal(search.value,'');assert.equal(visible().length,13);assert.equal(copy.disabled,false);assert.equal(writes.length,0);
  search.value='冷藏';search.fire('input');assert.equal(copy.disabled,false);fields['reply-keyword-clear'].fire('click');
  assert.equal(search.value,'');assert.equal(visible().length,13);assert.equal(copy.disabled,true);assert.equal(search.focused,true);
  search.value='價格及電話';search.fire('input');assert.deepEqual(visible(),['refund','unknown']);assert.equal(copy.disabled,true);
  search.value='試喝用藥';search.fire('input');assert.deepEqual(visible(),['health','unknown']);assert.equal(copy.disabled,true);
  search.value='沒有';search.fire('input');assert.deepEqual(visible(),['unknown']);assert.match(fields['reply-keyword-tip'].textContent,/沒有相符情境/);
  search.fire('keydown',{key:'Escape',preventDefault(){}});assert.equal(visible().length,13);assert.equal(copy.disabled,true);assert.equal(writes.length,0);
 });

test('symptoms and abnormal product signals take precedence over commercial shortcuts',async()=>{
 const {fields,buttons,writes}=setup();
 const cases=[
  ['試喝後頭暈','health'],['龜鹿膏胸悶','health'],['龜鹿飲喝完呼吸不順','health'],
  ['龜鹿飲怎麼保存吃完後暈眩','health'],['龜鹿飲嘔吐又想退款','refund'],
  ['胸痛、想退款','health'],['龜鹿膏發霉','refund'],['180ml玻璃罐漏液','refund'],
  ['試喝後包裝破損','refund'],['想了解一下龜鹿膏的價格與購買方式後續想問一下孕婦能吃嗎','health'],
  ['龜鹿膏不會頭暈嗎','health'],['購買龜鹿飲','purchase'],['龜鹿飲保存方式','storage'],
  ['想問龜鹿膏的價格和購買方式另外是否有試喝組，麻煩幫我了解一下狀況，喝完之後有胸悶','health'],
  ['價格'+ '問'.repeat(80),'unknown']
 ];
 for(const [q,id] of cases){
   fields['reply-keyword'].value=q;fields['reply-keyword'].fire('input');
   assert.equal(fields['reply-intent'].value,id,q);
   assert.equal(fields['reply-copy'].disabled,['health','refund','unknown'].includes(id),q);
   if(['health','refund','unknown'].includes(id)){await fields['reply-copy'].fire('click');assert.equal(writes.length,0);}
   if(id==='health')assert.match(fields['reply-note'].textContent,/緊急醫療協助/);
   if(id==='refund')assert.match(fields['reply-note'].textContent,/暫停食用/);
 }
 assert.doesNotMatch(html,/id="reply-keyword"[^>]+maxlength=/);
 assert.match(fields['reply-keyword-tip'].textContent,/80 字以內/);
});
test('natural after-sales and cancellation override trial and purchase shortcuts across all channels',async()=>{
 const cases=[
  ['訂單怎麼還沒收到','orderDelivery'],['出貨了嗎','orderDelivery'],['已匯款但沒收到','orderDelivery'],
  ['還沒收到','orderDelivery'],['試喝還沒收到','orderDelivery'],['試喝出貨了嗎','orderDelivery'],
  ['試喝訂單怎麼還沒收到','orderDelivery'],['試飲已經匯款了但還沒收到','orderDelivery'],
  ['已付款但沒收到，想購買龜鹿膏','orderDelivery'],['我要買龜鹿飲但上次訂單還沒收到','orderDelivery'],
  ['試喝寄出了嗎','orderDelivery'],['試喝配送進度','orderDelivery'],
  ['取消試喝','refund'],['試喝取消、再詢價','refund'],['取消訂單想重新購買','refund'],
  ['不要試喝','unknown'],['不想試飲，想購買','unknown'],
  ['試喝取消後胸悶','health'],['試喝沒收到，想退款','refund'],['試喝後發霉','refund'],
  ['申請試喝','trial'],['試喝運費','unknown'],['購買龜鹿膏','purchase'],['龜鹿膏怎麼保存','storage'],
  ['沒收到優惠通知','unknown']
 ];
 for(const channel of ['facebookComment','facebookDirect','instagramComment','instagramDirect','threadsReply']){
  const {fields,buttons,writes}=setup(channel);
  for(const [q,id] of cases){
   fields['reply-keyword'].value=q;fields['reply-keyword'].fire('input');
   assert.equal(fields['reply-intent'].value,id,channel+' '+q);
   assert.equal(buttons.find(b=>b.dataset.replyIntent===id).aria['aria-pressed'],'true',q);
   assert.equal(fields['reply-copy'].disabled,['refund','health','unknown'].includes(id),q);
   if(id==='orderDelivery'){
     assert.deepEqual(buttons.filter(b=>!b.hidden).map(b=>b.dataset.replyIntent),['orderDelivery','unknown'],q);
     assert.match(fields['reply-draft'].textContent,/協助確認|協助查詢/);
     assert.doesNotMatch(fields['reply-draft'].textContent,/申請試喝|訂購與試喝/);
   }
   if(['refund','health','unknown'].includes(id)){await fields['reply-copy'].fire('click');assert.equal(writes.length,0,q);}
  }
 }
});


test('website prefills, human handoff, explicit refusal and missing pickup are routed safely across five channels',async()=>{
 const cases=[
  ["我從仙加味官網進來，想詢問產品、試喝、購買或合作。","unknown",["product","purchase","trial","partner","unknown"]],
  ["我看了常見問題，還有問題想詢問。","unknown",["unknown"]],
  ["找客服","unknown",["unknown"]],
  ["我想找真人客服，試喝","unknown",["unknown"]],
  ["我想找真人客服，購買龜鹿膏","unknown",["unknown"]],
  ["我要人工，試喝","unknown",["unknown"]],
  ["想詢問購買方式、找客服","unknown",["unknown"]],
  ["轉真人客服買龜鹿膏","unknown",["unknown"]],
  ["聯絡客服詢問價格","unknown",["unknown"]],
  ["請不要下單","unknown",["unknown"]],
  ["先不要訂購","unknown",["unknown"]],
  ["不用訂購","unknown",["unknown"]],
  ["不想買龜鹿膏，想試喝","unknown",["unknown"]],
  ["產品","product",["product","unknown"]],
  ["產品介紹","product",["product","unknown"]],
  ["我想詢問產品","product",["product","unknown"]],
  ["試喝還沒領到","orderDelivery",["orderDelivery","unknown"]],
  ["龜鹿飲還沒拿到","orderDelivery",["orderDelivery","unknown"]],
  ["試喝沒取到","orderDelivery",["orderDelivery","unknown"]],
  ["試喝還沒收到","orderDelivery",["orderDelivery","unknown"]],
  ["取消試喝","refund",["refund","unknown"]],
  ["找真人客服，試喝後胸痛","health",["health","unknown"]],
  ["試喝後發霉要找客服","refund",["refund","unknown"]],
  ["購買龜鹿膏","purchase",["purchase","unknown"]],
  ["申請試喝","trial",["trial","unknown"]],
  ["我想詢問產品的價格","purchase",["purchase","unknown"]],
  ["商品和價格","purchase",["purchase","unknown"]],
  ["商家合作","partner",["partner","unknown"]],
  ["可以試喝嗎","trial",["trial","unknown"]],
  ["試喝及運費","unknown",["orderDelivery","trial","unknown"]],
  ["我想詢問龜鹿膏價格與購買方式，孕婦能吃嗎","health",["health","unknown"]]
 ];
 for(const channel of ['facebookComment','facebookDirect','instagramComment','instagramDirect','threadsReply']){
  const {fields,buttons,writes}=setup(channel);
  for(const [query,id,visible] of cases){
   const context=channel+' '+query;
   fields['reply-keyword'].value=query;fields['reply-keyword'].fire('input');
   assert.equal(fields['reply-intent'].value,id,context);
   assert.deepEqual(buttons.filter(b=>!b.hidden).map(b=>b.dataset.replyIntent),visible,context);
   assert.deepEqual(buttons.filter(b=>b.aria['aria-pressed']==='true').map(b=>b.dataset.replyIntent),[id],context);
   assert.equal(fields['reply-copy'].disabled,['health','refund','unknown'].includes(id),context);
   if(['health','refund','unknown'].includes(id)){await fields['reply-copy'].fire('click');assert.equal(writes.length,0,context);}
   if(id==='orderDelivery')assert.doesNotMatch(fields['reply-draft'].textContent,/申請試喝|訂購與試喝/,context);
  }
 }
});
