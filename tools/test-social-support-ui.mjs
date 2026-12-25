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
