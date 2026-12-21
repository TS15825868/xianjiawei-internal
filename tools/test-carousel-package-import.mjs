import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import {File} from 'node:buffer';
import vm from 'node:vm';
const source=readFileSync(new URL('../assets/js/publishing-app-v2.js',import.meta.url),'utf8');
const start=source.indexOf('async function parseCarouselPackage('),end=source.indexOf('function installCarouselEditor(',start);
assert.ok(start>=0&&end>start);
const parse=vm.runInNewContext(source.slice(start,end)+';parseCarouselPackage',{File,crypto:webcrypto,atob,Uint8Array});
const bytes=Array.from({length:5},(_,i)=>Buffer.from([255,216,255,10+i,217]));
const item=(b,i)=>({file:'img-'+i+'.jpeg',mime:'image/jpeg',bytes:b.length,sha256:createHash('sha256').update(b).digest('hex'),alt:'小老闆廟會活動插畫第'+(i+1)+'張',base64:b.toString('base64')});
const fixture=()=>({schema:'xjw-carousel-import-v1',post_id:'POST-1',caption:'仙加味｜圖片為 AI 製作的 Q 版活動情境插畫',items:bytes.map(item)});
const file=p=>new File([JSON.stringify(p)],'import.json');
test('package preserves original bytes, order, caption and alt without marking approved',async()=>{
 const p=fixture(),r=await parse(file(p),'POST-1');
 assert.equal(r.caption,p.caption);assert.equal(r.items.length,5);
 for(let i=0;i<5;i++){assert.deepEqual(Buffer.from(await r.items[i].file.arrayBuffer()),bytes[i]);assert.equal(r.items[i].expectedSha256,p.items[i].sha256);assert.equal(r.items[i].alt,p.items[i].alt);assert.equal(r.items[i].approved,undefined);}
});
test('reject wrong post, duplicate, altered bytes, MIME, size and missing evidence',async()=>{
 for(const mutate of [p=>p.post_id='OTHER',p=>p.items[1]=p.items[0],p=>p.items[0].base64=Buffer.from([255,216,255,99,217]).toString('base64'),p=>p.items[0].mime='image/png',p=>p.items[0].bytes=6*1024*1024,p=>p.items[0].alt='短',p=>p.caption='']){const p=fixture();mutate(p);await assert.rejects(parse(file(p),'POST-1'));}
});

const editorStart=source.indexOf('async function openExistingPostForm(');
const editorEnd=source.indexOf('function openPostForm(',editorStart);
function editorHarness(api,maintenanceReadonly=false){
 const forms=[],errors=[],calls=[],button={disabled:false};
 const open=vm.runInNewContext(source.slice(editorStart,editorEnd)+';openExistingPostForm',{
   state:{maintenanceReadonly},toast:(message)=>errors.push(message),
   openPostForm:post=>forms.push(post),
   api:(path,options)=>{calls.push([path,options]);return api();},
   setButtonBusy:b=>{b.disabled=true;return()=>b.disabled=false;}
 });
 return {run:()=>open('POST-1',button),button,forms,errors,calls};
}
const bound=()=>({id:'POST-1',status:'pending_review',updated_at:'2026-12-19T08:00:00Z',
 media_set:fixture().items.map(({sha256,alt},i)=>({id:'asset-'+i,sha256,alt,position:i}))});
test('edit loads latest full carousel, preserves ordered evidence and never writes on open',async()=>{
 const full=bound(),h=editorHarness(async()=>full);
 await h.run();
 assert.equal(h.calls.length,1);
 assert.equal(h.calls[0][0],'/posts/POST-1');
 assert.equal(h.calls[0][1].method,undefined);
 assert.deepEqual(h.forms,[full]);
 assert.equal(h.button.disabled,false);
 assert.deepEqual(h.errors,[]);
});
test('do not open from the list or incomplete details after read failure/unsupported state',async()=>{
 for(const val of [null,{...bound(),media_set:undefined},{...bound(),id:'OTHER'},{...bound(),status:'scheduled'},{...bound(),updated_at:''}]){
   const h=editorHarness(async()=>val);await h.run();
   assert.equal(h.forms.length,0);assert.equal(h.errors.length,1);assert.equal(h.button.disabled,false);
 }
 const bad=editorHarness(async()=>{throw Error('network');});await bad.run();assert.deepEqual(bad.errors,['network']);
 const readOnly=editorHarness(async()=>bound(),true);await readOnly.run();assert.equal(readOnly.calls.length,0);
});
test('an authoritative single-image detail and duplicate click are handled',async()=>{
 const post={...bound(),media_set:[]};
 const h=editorHarness(async()=>post);await Promise.all([h.run(),h.run()]);
 assert.equal(h.calls.length,1);assert.deepEqual(h.forms,[post]);
});
