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
