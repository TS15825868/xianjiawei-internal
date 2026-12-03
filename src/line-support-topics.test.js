import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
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
    assert.equal(url.href,'https://ts-line.onrender.com/internal/erp/line-support-topics');
    assert.equal(opts.redirect,'error');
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
    assert.deepEqual(await res.json(),{code:'support_store_unavailable'});
  }
});
