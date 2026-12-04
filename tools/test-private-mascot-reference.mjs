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

import fs from 'node:fs';
import vm from 'node:vm';
const scope={module:{exports:{}},crypto,Uint8Array,Error,Array,Response};
vm.runInNewContext(fs.readFileSync(new URL('../assets/js/private-mascot-owner-ui.js',import.meta.url),'utf8'),scope);
const ui=scope.module.exports;
test('owner UI never uploads without explicit confirmation and owner access',async()=>{
 let calls=0;const reject=async()=>{calls++;return Response.json({role:'content',active:1});};
 await assert.rejects(ui.importReference(reject,null,false));assert.equal(calls,0);
 await assert.rejects(ui.importReference(reject,null,true));assert.equal(calls,1);
 assert.equal(await ui.checkOwner(async()=>Response.json({role:'owner',active:1,maintenance_no_login:true})),false);
});
test('owner UI verifies byte-for-byte readback, never uses public media',async()=>{
 const bytes=new Uint8Array([255,216,255,217]);const file=new File([bytes],'test.jpg',{type:'image/jpeg'});const checked=await ui.verifyOriginal(file);
 const calls=[];const fetcher=async(path,options)=>{calls.push([path,options.method||'GET']);
  if(path==='/api/me')return Response.json({role:'owner',active:1});
  assert.equal(path,'/api/private-mascot-reference');assert.equal(options.cache,'no-store');
  if(options.method==='POST'){assert.equal(options.headers['x-xjw-confirm-private-reference'],checked.sha256);return Response.json({code:'imported',public:false,publishable:false,sha256:checked.sha256,bytes:4},{status:201});}
  return new Response(bytes,{headers:{'content-type':'image/jpeg'}});
 };
 assert.deepEqual(JSON.parse(JSON.stringify(await ui.importReference(fetcher,file,true))),{bytes:4,sha256:checked.sha256});
 assert.deepEqual(calls,[['/api/me','GET'],['/api/private-mascot-reference','POST'],['/api/private-mascot-reference','GET']]);
 const mismatch=async(path,options)=>path==='/api/me'||options.method==='POST'?fetcher(path,options):new Response(new Uint8Array([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});
 await assert.rejects(ui.importReference(mismatch,file,true),/回讀尚未驗證/);
});
test('publishing panel retains review boundaries and current product policy',()=>{
 const page=fs.readFileSync(new URL('../publishing.html',import.meta.url),'utf8');
 assert.match(page,/private-mascot-controls" hidden/);
 assert.match(page,/private-mascot-import" disabled/);
 assert.match(page,/private-mascot-owner-ui\.js/);
 assert.match(page,/自製龜鹿膠及龜鹿湯塊已退出現行銷售推薦/);
 assert.doesNotMatch(page,/正式公開主產品：[^。]*龜鹿湯塊/);
});

test('private reference UI is included in the actual static deployment bundle',()=>{
 const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
 assert.ok(pkg.scripts['build:static'].includes('cp assets/js/private-mascot-owner-ui.js dist/assets/js/private-mascot-owner-ui.js'));
});
