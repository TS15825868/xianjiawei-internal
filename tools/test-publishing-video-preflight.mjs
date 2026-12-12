import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {uploadMedia} from '../src/media-upload.js';

const source = readFileSync(new URL('../assets/js/publishing-video-preflight.js', import.meta.url),'utf8');
const html = readFileSync(new URL('../publishing.html', import.meta.url),'utf8');
const makeEl = () => ({
  listeners:{}, disabled:true, hidden:true, textContent:'',
  addEventListener(type, callback){this.listeners[type]=callback;},
  removeAttribute(name){delete this[name];}, load(){}, pause(){},
});
function setup(fetch) {
  const [file, preview, check, status, win] = Array.from({length:5},makeEl);
  const map = {'#videoPreflightFile':file,'#videoPreflightPreview':preview,'#videoPreflightCheck':check,'#videoPreflightStatus':status};
  const revoked=[];
  vm.runInNewContext(source,{
    document:{getElementById:()=>({querySelector:key=>map[key]})},window:win,
    URL:{createObjectURL:f=>'blob:'+f.name,revokeObjectURL:u=>revoked.push(u)},fetch,
    AbortController,setTimeout,clearTimeout,
  });
  return {file,preview,check,status,win,revoked, select(selected){file.files=selected?[selected]:[];file.listeners.change();}};
}
const pass = {ok:true,stored:false,publishable:false,mime_type:'video/mp4',codec:'h264',
  bytes:23,width:720,height:1280,seconds:18.5,sha256:'a'.repeat(64)};

test('only explicit click posts a file to the authenticated no-store preflight; selection previews locally', async () => {
  assert.match(html,/id="videoPreflightPreview" controls playsinline preload="metadata"/);
  assert.match(html,/publishing-video-preflight\.js\?v=/);
  const requests=[];
  const ui=setup(async (...args)=>{requests.push(args);return {ok:true,json:async()=>pass};});
  const file={name:'first.mp4',type:'video/mp4',size:23};
  ui.select(file);
  assert.equal(ui.preview.src,'blob:first.mp4');assert.equal(ui.check.disabled,false);
  assert.equal(requests.length,0);
  await ui.check.listeners.click();
  const [path,request]=requests[0];
  assert.equal(path,'/api/media-upload?preflight=mp4');
  assert.equal(request.method,'POST');assert.equal(request.credentials,'same-origin');
  assert.equal(request.redirect,'error');assert.equal(request.body,file);
  assert.match(ui.status.textContent,/18\.50 秒。未儲存、未核准、未發布/);
  ui.select({name:'next.mp4',type:'video/mp4',size:23});
  assert.deepEqual(ui.revoked,['blob:first.mp4']);
  ui.win.listeners.pagehide();
  assert.equal(ui.preview.hidden,true);
  assert.deepEqual(ui.revoked,['blob:first.mp4','blob:next.mp4']);
});

test('oversize files are never sent and storage or publication receipts cannot be mistaken for preflight',async()=>{
  let calls=0;const ui=setup(async()=>{calls++;return {ok:true,json:async()=>({...pass,stored:true})};});
  ui.select({name:'large.mp4',type:'video/mp4',size:8*1024*1024+1});await ui.check.listeners.click();
  assert.equal(calls,0);assert.equal(ui.preview.hidden,true);
  ui.select({name:'test.mp4',type:'video/mp4',size:23});await ui.check.listeners.click();
  assert.match(ui.status.textContent,/完整的無儲存預審回執/);
});

test('selecting another file aborts a previous request without overwriting its preview state',async()=>{
  let finish,signal;const ui=setup((_,options)=>{signal=options.signal;return new Promise(resolve=>{finish=resolve;});});
  ui.select({name:'test.mp4',size:23});
  const running=ui.check.listeners.click();
  ui.select({name:'new.mp4',size:23});
  assert.equal(signal.aborted,true);
  finish({ok:true,json:async()=>pass});
  await running;
  assert.match(ui.status.textContent,/尚未送出/);
  assert.equal(ui.preview.src,'blob:new.mp4');
});

function box(type,...parts){
  const payload=Buffer.concat(parts),head=Buffer.alloc(8);
  head.writeUInt32BE(payload.length+8);head.write(type,4);
  return Buffer.concat([head,payload]);
}
function mp4(){
  const timing=Buffer.alloc(20);timing.writeUInt32BE(1000,12);timing.writeUInt32BE(18000,16);
  const handler=Buffer.alloc(12);handler.write('vide',8);
  const track=Buffer.alloc(78);track.writeUInt16BE(720,24);track.writeUInt16BE(1280,26);
  const counter=Buffer.alloc(8);counter.writeUInt32BE(1,4);
  const desc=box('stsd',counter,box('avc1',track,box('avcC',Buffer.alloc(7))));
  return Buffer.concat([box('ftyp',Buffer.alloc(8)),box('moov',box('trak',box('mdia',box('mdhd',timing),box('hdlr',handler),box('minf',box('stbl',desc))))),box('mdat',Buffer.alloc(1))]);
}
test('existing Worker rejects unauthorized and returns valid MP4 metadata without touching D1',async()=>{
  let accesses=0;
  const env={get DB(){accesses++;throw Error('Unexpected D1 access');}};
  const request=()=>new Request('https://erp.invalid/api/media-upload?preflight=mp4',{
    method:'POST',headers:{'content-type':'video/mp4'},body:mp4(),
  });
  const denied=await uploadMedia(request(),env,{role:'sales'});
  assert.equal(denied.status,403);
  const response=await uploadMedia(request(),env,{role:'owner'});
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.stored,false);assert.equal(body.publishable,false);
  assert.equal(body.width,720);assert.equal(body.height,1280);
  assert.equal(body.seconds,18);assert.match(body.sha256,/^[a-f0-9]{64}$/);
  assert.equal(accesses,0);
});
