import {test} from 'node:test';
import assert from 'node:assert/strict';
import {imageHash} from '../src/ai-quality-review.js';
const url='https://raw.githubusercontent.com/TS15825868/xianjiawei-internal/main/assets/image.jpg';
test('Cloudflare-compatible image fetch never follows redirects',async()=>{
 const original=globalThis.fetch;try{globalThis.fetch=async(u,options)=>{assert.equal(options.redirect,'manual');return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/jpeg'}})};assert.match(await imageHash(url),/^[a-f0-9]{64}$/)}finally{globalThis.fetch=original}
});
test('redirect to a different image cannot satisfy hash verification',async()=>{
 const original=globalThis.fetch;try{globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:'https://example.com/evil.jpg'}});await assert.rejects(imageHash(url),/圖片無法讀取/)}finally{globalThis.fetch=original}
});
test('untrusted origin rejected before any network request',async()=>{
 const original=globalThis.fetch;try{globalThis.fetch=async()=>{throw Error('unexpected network')};await assert.rejects(imageHash('https://example.com/image.jpg'),/正式允許範圍/)}finally{globalThis.fetch=original}
});

const ownId='IMG-ORIG-12345678-abcd-abcd-abcd-123456789abc';
const ownUrl='https://xianjiawei-internal.tung314069.workers.dev/media/'+ownId;
const bytes=Uint8Array.from([255,216,255,217]);
const expected=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
function localStore({missing=false,broken=false}={}){
 const base64=Buffer.from(broken?Uint8Array.from([255,216,255,0]):bytes).toString('base64');
 return {DB:{prepare(query){return {bind(id){
  assert.equal(id,ownId);
  return {
   first:async()=>query.includes('media_assets')?(missing?null:{mime_type:'image/jpeg',bytes:4}):{bytes:4,sha256:expected},
   all:async()=>({results:[{part:0,data_base64:base64}]})
  };
 }}}}};
}
test('own original bytes are hashed through storage without a public request',async()=>{
 const original=globalThis.fetch;try{globalThis.fetch=async()=>{assert.fail('own origin must not be fetched')};
 assert.equal(await imageHash(ownUrl,localStore()),expected);
 await assert.rejects(imageHash(ownUrl,localStore({missing:true})),/圖片無法讀取/);
 await assert.rejects(imageHash(ownUrl,localStore({broken:true})),/圖片無法讀取/);
 await assert.rejects(imageHash(ownUrl+'?download=1',localStore()),/正式允許範圍/);
 }finally{globalThis.fetch=original}
});
