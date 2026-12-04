import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privateMascotReference,mascotReferencePath} from '../src/private-mascot-reference.js';
import authority from '../config/mascot-authority-current.json' with {type:'json'};
const url='https://erp.example.test'+mascotReferencePath;
const owner=async()=>({role:'owner',active:1});
const env={DB:{prepare(){throw Error('unexpected database access')},exec(){throw Error('unexpected database write')}}};
const post=(headers={},body=new Uint8Array(1))=>new Request(url,{method:'POST',headers:{origin:'https://erp.example.test','content-type':'image/jpeg','x-xjw-confirm-private-reference':authority.reference.sha256,...headers},body});
test('private reference route rejects unauthenticated or non-owner access before storage',async()=>{
 for(const [auth,status] of [[async()=>{throw Error('denied')},401],[async()=>({role:'admin',active:1}),403],[async()=>({role:'content',active:1}),403],[async()=>({role:'owner',active:0}),403]]){
  for(const req of [new Request(url),post()]){
   const res=await privateMascotReference(req,env,{authenticate:auth});
   assert.equal(res.status,status);assert.equal(res.headers.get('cache-control'),'private, no-store');assert.equal(res.headers.get('access-control-allow-origin'),null);
  }
 }
});
test('explicit owner import rejects cross-origin, wrong MIME, size and altered bytes without storage',async()=>{
 for(const [req,status] of [[post({origin:'https://other.example.test'}),403],[post({'x-xjw-confirm-private-reference':'wrong'}),403],[post({'content-type':'image/png'}),415],[post({'content-length':'1'}),413],[post({},new Uint8Array(authority.reference.bytes+1)),422],[post(),422],[post({},new Uint8Array(authority.reference.bytes)),422]]){
  assert.equal((await privateMascotReference(req,env,{authenticate:owner})).status,status);
 }
 const fake=new Uint8Array(authority.reference.bytes);fake.set([255,216,255]);
 assert.equal((await privateMascotReference(post({},fake),env,{authenticate:owner})).status,422);
});
test('private read uses only exact hash key and rejects missing or damaged bytes; no public route',async()=>{
 let reads=0;const db={prepare(sql){assert.match(sql,/WHERE sha256=\?/);return{bind(sha){assert.equal(sha,authority.reference.sha256);return{async first(){reads++;return reads===1?null:{data_base64:'AAAA'};}}}}}};
 for(const code of [404,409]){
  const res=await privateMascotReference(new Request(url),{DB:db},{authenticate:owner});
  assert.equal(res.status,code);assert.equal(res.headers.get('cross-origin-resource-policy'),'same-origin');assert.equal(res.headers.get('cache-control'),'private, no-store');
 }
 assert.equal((await privateMascotReference(new Request(url+'?public=1'),env,{authenticate:owner})).status,404);
 assert.equal((await privateMascotReference(new Request('https://erp.example.test/media/mascot'),env,{authenticate:owner})).status,404);
});
