import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/full-system-entry.js';
const html=readFileSync(new URL('../social-support.html',import.meta.url),'utf8');
test('free internal help UI is genuine HTML, no customer data input or outbound send',()=>{
 assert.match(html,/<html lang="zh-Hant-TW">/);
 assert.match(html,/<meta name="robots" content="noindex,nofollow,noarchive">/);
 assert.match(html,/\/api\/social-facts\/suggest/);
 assert.match(html,/\/api\/ai-ops\/readiness/);
 assert.match(html,/\/api\/line-handoff/);
 assert.match(html,/id="load-line-handoffs"/);
 assert.match(html,/confirmManual:true/);
 assert.match(html,/confirmHandledInOfficialLine:true/);
 assert.match(html,/已在官方 LINE 處理完成/);
 assert.match(html,/id="check-ai-ops"/);
 assert.match(html,/data\?\.readOnly!==true/);
 assert.match(html,/data\?\.customerSend!==false/);
 assert.match(html,/credentials:'same-origin'/);
 assert.match(html,/data\?\.sent!==false/);
 assert.match(html,/data\?\.humanReviewRequired!==true/);
 assert.doesNotMatch(html,/api\/social-ai\/draft|api\.openai|https:\/\/graph\.|\/messages\/reply|threads_publish|<input.*name="(?:phone|customer|message)"/i);
});
test('Cloudflare Worker delivers staff page through unchanged protected asset pipeline',async()=>{
 let path='';
 const request=new Request('https://internal.example/social-support.html');
 const env={ASSETS:{fetch:async url=>{path=new URL(url.url).pathname;return new Response('<html>仙加味備援</html>',{headers:{'content-type':'text/html'}})}}};
 const r=await app.fetch(request,env,{});
 assert.equal(r.status,200);
 assert.equal(path,'/social-support.html');
 assert.match(await r.text(),/仙加味備援/);
 assert.equal(r.headers.get('cache-control'),'no-store');
});

test('staff status shows publishing retry and stuck delivery counts without outbound API writes',()=>{
 assert.match(html,/社群發送紀錄：/);
 assert.match(html,/發送中逾15分鐘/);
 assert.match(html,/舊紀錄缺發布 ID/);
 assert.match(html,/publicationQueue\?\.schema==='available'/);
});

test('customer-service quick cards link to five existing keyboard-focusable sections',()=>{
 const cardNav=html.match(/<nav class="quick-grid" aria-label="客服工作快選">([\s\S]*?)<\/nav>/)?.[1];
 assert.ok(cardNav);
 const targets=[...cardNav.matchAll(/<a href="#([^"]+)"><strong>[^<]+<\/strong><span>[^<]+<\/span><\/a>/g)].map(m=>m[1]);
 assert.deepEqual(targets,['product-draft-heading','reply-shortcuts-heading','antler-quote-heading','handoff-heading','ai-ops-heading']);
 for(const id of targets) {
  assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
  assert.match(html,new RegExp('<h2 id="'+id+'" tabindex="-1">'));
 }
 assert.match(html,/\.quick-grid a\{[^}]*min-height:64px/);
 assert.match(html,/\.quick-grid a:focus-visible/);
 assert.match(html,/@media\(max-width:360px\)\{\.quick-grid\{grid-template-columns:1fr\}\}/);
 assert.doesNotMatch(cardNav,/<button|https?:|\/api\//);
});

test('LINE handoff page reaches older events and serializes operator actions without sending',async()=>{
 const script=html.slice(html.indexOf("const handoffLoad=document"),html.indexOf("</script>",html.indexOf("const handoffLoad=document")));
 const elements=new Map();
 function el(){
  const e={children:[],handlers:{},disabled:false,className:'',_text:'',
   addEventListener(k,fn){this.handlers[k]=fn},appendChild(v){this.children.push(v)},replaceChildren(){this.children=[];this._text=''},
   querySelectorAll(tag){return this.children.flatMap(v=>[...(v.tag===tag?[v]:[]),...v.querySelectorAll(tag)])},
   get textContent(){return this._text},set textContent(v){this._text=v;this.children=[]}
  };return e;
 }
 const document={getElementById(id){if(!elements.has(id))elements.set(id,el());return elements.get(id)},createElement(tag){const e=el();e.tag=tag;return e}};
 const olderId='synthetic_event_20_'+('x'.repeat(90))+'_old00020';
 const rows=Array.from({length:21},(_,i)=>({eventId:i===20?olderId:'synthetic_event_'+i,eventType:'message',assigned:false}));
 const calls=[];let resumePost,postMode='confirmed';
 async function fetch(url,init){
  calls.push([url,init]);const u=new URL(url,'https://isolated.example');
  if(init.method==='GET'){const offset=Number(u.searchParams.get('offset'));return Response.json({ok:true,sent:false,readOnly:true,externalRepliesVerified:false,containsCustomerMessage:false,offset,limit:20,items:rows.slice(offset,offset+20)})}
  return new Promise(resolve=>{resumePost=()=>{const id=u.pathname.split('/')[3];resolve(Response.json({ok:true,sent:false,eventId:postMode==='confirmed'?id:'synthetic_wrong',action:'claim',externalReplyVerified:false,customerReplySent:false,state:'claimed',manuallyAttested:false}))}});
 }
 const {runInNewContext}=await import('node:vm');
 runInNewContext(script,{document,fetch,confirm:()=>true,URL,Set,Array,Number,Error});
 const load=document.getElementById('load-line-handoffs'),next=document.getElementById('next-line-handoffs'),prev=document.getElementById('prev-line-handoffs'),list=document.getElementById('line-handoff-list'),status=document.getElementById('line-handoff-status');
 await load.handlers.click();assert.equal(list.children.length,20);assert.equal(next.disabled,false);assert.equal(prev.disabled,true);
 await next.handlers.click();assert.equal(list.children.length,1);assert.match(list.children[0].children[0].textContent,/synthetic_ev…old00020/);assert.ok(!list.children[0].children[0].textContent.includes(olderId));assert.equal(next.disabled,true);assert.equal(prev.disabled,false);
 const act=list.querySelectorAll('button')[0],pending=act.handlers.click();
 assert.equal(load.disabled,true);assert.equal(prev.disabled,true);assert.equal(act.disabled,true);
 await act.handlers.click();await load.handlers.click();assert.equal(calls.filter(c=>c[1].method==='POST').length,1);assert.ok(calls.at(-1)[0].includes(olderId));
 resumePost();await pending;assert.match(status.textContent,/已更新內部接手狀態/);assert.match(calls.at(-1)[0],/offset=0$/);
 postMode='invalid';const second=list.querySelectorAll('button')[0].handlers.click();resumePost();await second;
 assert.match(status.textContent,/未確認/);assert.equal(list.children.length,0);assert.equal(load.disabled,false);assert.equal(next.disabled,true);
 assert.ok(calls.every(([url])=>url.startsWith('/api/line-handoff')));
});
