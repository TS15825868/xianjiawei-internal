import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { lineSupportKnowledge } from './line-support-knowledge.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fullSystem from './full-system-entry.js';
import { lineSupportTopics } from './line-support-topics.js';
const fixture='unit-test-only-hmac-not-a-real-credential';
const env={LINE_SUPPORT_BRIDGE_SECRET:fixture,LINE_SUPPORT_RENDER_URL:'https://ts-line.onrender.com'};
const request=(method='GET')=>new Request('https://erp.example.invalid/api/line-support-topics',{method});
const owner=async()=>({role:'owner',active:1});
test('ERP support read is owner/admin only and fails closed before upstream requests',async()=>{
  let calls=0;
  const fetcher=async()=>{calls++;throw Error('unexpected upstream request')};
  for(const [req,auth,settings,status] of [
    [request('POST'),owner,env,405],
    [request(),async()=>{throw Error('not authenticated')},env,401],
    [request(),async()=>({role:'staff',active:1}),env,403],
    [request(),async()=>({role:'admin',active:0}),env,403],
    [request(),owner,{},503],
    [request(),owner,{...env,LINE_SUPPORT_RENDER_URL:'https://example.invalid'},503],
    [request(),owner,{...env,LINE_SUPPORT_RENDER_URL:'http://ts-line.onrender.com'},503]
  ]){
    const res=await lineSupportTopics(req,settings,{authenticate:auth,fetcher});
    assert.equal(res.status,status);
    assert.equal(res.headers.get('cache-control'),'no-store');
  }
  assert.equal(calls,0);
});
test('ERP sends the exact LINE HMAC envelope and returns only aggregate fields',async()=>{
  const nonces=[];
  const fetcher=async(url,opts)=>{
    assert.equal(url,'https://ts-line.onrender.com/internal/erp/line-support-topics');
    assert.equal(opts.signal.aborted,false);
    assert.equal(opts.redirect,'manual');
    const ts=opts.headers['x-xjw-timestamp'];
    const nonce=opts.headers['x-xjw-nonce'];
    assert.match(ts,/^\d{10}$/);
    assert.ok(Math.abs(Date.now()/1000-Number(ts))<5);
    assert.match(nonce,/^[0-9a-f-]{36}$/);
    nonces.push(nonce);
    assert.equal(opts.headers['x-xjw-signature'],createHmac('sha256',fixture).update(['v1','GET','/internal/erp/line-support-topics',ts,nonce].join('\n')).digest('hex'));
    assert.equal(Object.keys(opts.headers).length,3);
    return Response.json({topics:[{category:'shipping',occurrences:2,last_seen:'2026-12-01T00:00:00Z',review_state:'pending',customer_id:'synthetic-private',question:'synthetic-private'}]});
  };
  for(const authenticate of [owner,async()=>({role:'admin',active:1})]){
    const res=await lineSupportTopics(request(),env,{authenticate,fetcher});
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{topics:[{category:'shipping',occurrences:2,last_seen:'2026-12-01T00:00:00Z',review_state:'pending'}]});
  }
  assert.equal(new Set(nonces).size,2);
});
test('upstream error and malformed data never become a successful empty result',async()=>{
  for(const fetcher of [async()=>new Response(null,{status:409}),async()=>Response.json({topics:null}),async()=>{throw Error('timeout')}]) {
    const res=await lineSupportTopics(request(),env,{authenticate:owner,fetcher});
    assert.equal(res.status,503);
    assert.equal((await res.json()).code,'support_store_unavailable');
  }
});


const knowledgeUrl='https://erp.example.invalid/api/line-support-knowledge?category=shipping';
const operator=(role='owner',active=1,email=' Reviewer@Example.invalid ')=>async()=>({role,active,email});
const knowledgePost=(payload,origin='https://erp.example.invalid')=>new Request(knowledgeUrl,{
  method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(payload)
});

test('knowledge review rejects unauthorized access and cross-origin writes before D1',async()=>{
  const noDb={get DB(){assert.fail('unexpected database access');}};
  const save={action:'save',revision:0,question:'Question',answer:'Answer'};
  for(const [req,auth,status,code] of [
    [new Request(knowledgeUrl),async()=>{throw Error('not authenticated')},401,'access_required'],
    [new Request(knowledgeUrl),operator('staff'),403,'role_denied'],
    [new Request(knowledgeUrl),operator('admin',0),403,'role_denied'],
    [knowledgePost(save,'https://other.example.invalid'),operator(),403,'same_origin_json_required'],
    [knowledgePost(save),operator('admin',1,''),403,'operator_identity_unavailable'],
    [knowledgePost({...save,answer:'x'.repeat(9000)}),operator(),413,'body_too_large']
  ]){
    const response=await lineSupportKnowledge(req,noDb,auth);
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(await response.json(),{code});
  }
});

test('knowledge review persists atomic revisions and operator audit in isolated SQLite',async(t)=>{
  const sqlite=new DatabaseSync(':memory:');
  t.after(()=>sqlite.close());
  sqlite.exec(readFileSync(new URL('../docs/cloudflare-line-support-knowledge-schema.sql',import.meta.url),'utf8'));
  const env={DB:{prepare(sql){const statement=sqlite.prepare(sql);return {
    bind(...args){return {first:async()=>statement.get(...args),all:async()=>({results:statement.all(...args)})};}
  };}}};
  const decline=operator('admin',1,'returner@example.invalid');
  const call=(data,auth=operator())=>lineSupportKnowledge(knowledgePost(data),env,auth);
  const put=(revision,question,answer)=>call({action:'save',revision,question,answer});
  const expect=async(pending,status,json)=>{
    const response=await pending;
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(await response.json(),json);
  };
  await expect(put(0,' Where does it ship? ',' Check options. '),201,{revision:1,state:'draft'});
  await expect(put(0,'Stale writer','Ignore'),409,{code:'revision_conflict'});
  await expect(call({action:'return',revision:1},decline),201,{revision:2,state:'returned'});
  await expect(call({action:'approve',revision:1}),409,{code:'revision_conflict'});
  await expect(call({action:'approve',revision:2}),409,{code:'revision_conflict'});
  await expect(put(2,'Where does it ship?','Updated options.'),201,{revision:3,state:'draft'});
  await expect(call({action:'approve',revision:3}),201,{revision:4,state:'approved'});
  await expect(call({action:'return',revision:4},decline),409,{code:'revision_conflict'});
  const response=await lineSupportKnowledge(new Request(knowledgeUrl),env,operator());
  assert.equal(response.status,200);
  const data=await response.json();
  assert.deepEqual(data.versions.map(({state,revision,question,answer,actor})=>[state,revision,question,answer,actor]),[
    ['approved',4,'Where does it ship?','Updated options.','reviewer@example.invalid'],
    ['draft',3,'Where does it ship?','Updated options.','reviewer@example.invalid'],
    ['returned',2,'Where does it ship?','Check options.','returner@example.invalid'],
    ['draft',1,'Where does it ship?','Check options.','reviewer@example.invalid']
  ]);
  assert.ok(data.versions.every(row=>Number.isFinite(Date.parse(row.changed_at))));
});


test('LINE support links serve only their own page and client script, not the publishing shell',async()=>{
  const paths=['/line-support.html','/assets/js/line-support-topics.js'];
  const calls=[];
  const env={ASSETS:{fetch:async r=>{calls.push(new URL(r.url).pathname);return new Response('line-support-fixture');}}};
  for(const path of paths) {
    const res=await fullSystem.fetch(new Request('https://erp.example.invalid'+path),env,{});
    assert.equal(res.status,200);
    assert.equal(res.headers.get('x-xianjiawei-ui'),'line-support');
    assert.equal(await res.text(),'line-support-fixture');
  }
  assert.deepEqual(calls,paths);
});
test('Only an authenticated operator gets a bounded bridge failure reason, no upstream data',async()=>{
  for(const [status,reason] of [[302,'upstream_http'],[401,'bridge_auth'],[503,'support_backend'],[429,'upstream_http']]){
    const r=await lineSupportTopics(request(),env,{authenticate:owner,fetcher:async()=>new Response('private upstream body ignored',{status})});
    assert.equal(r.status,503);
    assert.deepEqual(await r.json(),{code:'support_store_unavailable',reason});
  }
});


test('Default bridge fetch keeps the Workers global receiver and uses an abort signal',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=function(url,opts){
    assert.equal(this,globalThis);
    assert.equal(url,'https://ts-line.onrender.com/internal/erp/line-support-topics');
    assert.equal(opts.signal.aborted,false);
    return Promise.resolve(Response.json({topics:[]}));
  };
  try {assert.equal((await lineSupportTopics(request(),env,{authenticate:owner})).status,200);}
  finally{globalThis.fetch=original;}
  const failure=await lineSupportTopics(request(),env,{authenticate:owner,fetcher:async()=>{throw Error('network');}});
  assert.deepEqual(await failure.json(),{code:'support_store_unavailable',reason:'bridge_transport'});
});


test('approved knowledge preview is staff-only and never falls back to older text',async(t)=>{
  const sqlite=new DatabaseSync(':memory:');
  t.after(()=>sqlite.close());
  sqlite.exec(readFileSync(new URL('../docs/cloudflare-line-support-knowledge-schema.sql',import.meta.url),'utf8'));
  const env={DB:{prepare(sql){const statement=sqlite.prepare(sql);return {
    bind(...args){return {first:async()=>statement.get(...args),all:async()=>({results:statement.all(...args)})};}
  };}}};
  const previewUrl=knowledgeUrl+'&view=approved';
  const expected=async(pending,status,body)=>{
    const response=await pending;
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(await response.json(),body);
  };
  const noDb={get DB(){assert.fail('unexpected database access');}};
  const query=(url=previewUrl,auth=operator(),db=env)=>lineSupportKnowledge(new Request(url),db,auth);
  const edit=(action,revision,question,answer)=>lineSupportKnowledge(
    knowledgePost({action,revision,question,answer}),env,operator());
  const hidden={approved:null};

  await expected(query(previewUrl,async()=>{throw Error('denied');},noDb),401,{code:'access_required'});
  await expected(query(previewUrl,operator('staff'),noDb),403,{code:'role_denied'});
  await expected(query(previewUrl,operator('admin',0),noDb),403,{code:'role_denied'});
  await expected(query(previewUrl+'&view=approved',operator(),noDb),400,{code:'invalid_view'});
  await expected(query(knowledgeUrl+'&view=draft',operator(),noDb),400,{code:'invalid_view'});

  await expected(query(),200,hidden);
  await expected(edit('save',0,'Question','Old approved answer'),201,{revision:1,state:'draft'});
  await expected(query(),200,hidden);
  await expected(edit('approve',1),201,{revision:2,state:'approved'});
  await expected(query(previewUrl,operator('admin')),200,{approved:{
    category:'shipping',revision:2,question:'Question',answer:'Old approved answer',
  }});
  await expected(query(previewUrl.replace('shipping','other')),200,hidden);
  await expected(edit('save',2,'Question','Private draft answer'),201,{revision:3,state:'draft'});
  await expected(query(),200,hidden);
  await expected(edit('approve',1),409,{code:'revision_conflict'});
  await expected(edit('return',3),201,{revision:4,state:'returned'});
  await expected(query(),200,hidden);
  await expected(edit('save',4,'Question','Replacement answer'),201,{revision:5,state:'draft'});
  await expected(edit('approve',5),201,{revision:6,state:'approved'});
  await expected(query(),200,{approved:{
    category:'shipping',revision:6,question:'Question',answer:'Replacement answer',
  }});
  await expected(query(previewUrl,operator(),{DB:{prepare(){throw Error('fixture offline');}}}),
    503,{code:'knowledge_store_unavailable'});
});
