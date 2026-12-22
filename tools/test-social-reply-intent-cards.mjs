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
 return {value,dataset:data,textContent:'',disabled:false,aria:{},
  addEventListener:(type,handler)=>{handlers[type]=handler;},
  setAttribute(name,v){this.aria[name]=v;},
  fire(type){return handlers[type]?.();}
 };
}
function setup(channel='facebookComment') {
 const fields={
  'reply-channel':element(channel),'reply-intent':element('product'),
  'reply-draft':element(),'reply-copy':element(),'reply-note':element()
 };
 const buttons=cards.map(id=>element('',{replyIntent:id}));
 let writes=[];
 const document={getElementById:id=>fields[id],querySelectorAll:s=>{assert.equal(s,'[data-reply-intent]');return buttons;}};
 const navigator={clipboard:{writeText:async text=>{writes.push(text);}}};
 runInNewContext(script,{document,navigator});
 return {fields,buttons,writes};
}

test('six common cards are unique, semantically buttons and retain the complete selector',()=>{
 assert.equal(cards.length,6);
 assert.equal(new Set(cards).size,6);
 assert.deepEqual(cards,['product','purchase','pasteUsage','blockUsage','potUsage','partner']);
 for(const id of [...cards,'refund','health','unknown'])assert.match(html,new RegExp('<option value="'+id+'">'));
 assert.match(html,/role="group" aria-label="常用回覆情境"/);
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
   assert.equal(via.fields['reply-copy'].disabled,false);
   assert.deepEqual(via.buttons.filter(b=>b.aria['aria-pressed']==='true').map(b=>b.dataset.replyIntent),[id]);
   assert.equal(via.writes.length,0,'selecting a card never copies or sends');
  }
 }
});

test('manual-only situations deselect cards and never copy',async ()=>{
 const {fields,buttons,writes}=setup();
 for (const id of ['refund','health','unknown']) {
  fields['reply-intent'].value=id;
  fields['reply-intent'].fire('change');
  assert.ok(buttons.every(b=>b.aria['aria-pressed']==='false'));
  assert.equal(fields['reply-copy'].disabled,true);
  await fields['reply-copy'].fire('click');
 }
 assert.equal(writes.length,0);
});

test('changing channel updates preview while retaining correct card; copy still explicit',async ()=>{
 const {fields,buttons,writes}=setup();
 assert.equal(buttons[0].aria['aria-pressed'],'true');
 buttons[2].fire('click');
 fields['reply-channel'].value='instagramDirect';
 fields['reply-channel'].fire('change');
 assert.equal(buttons[2].aria['aria-pressed'],'true');
 assert.match(fields['reply-draft'].textContent,/可用仙加味官方 LINE/);
 assert.equal(writes.length,0);
 await fields['reply-copy'].fire('click');
 assert.deepEqual(writes,[fields['reply-draft'].textContent]);
 assert.match(fields['reply-note'].textContent,/尚未發送/);
});
