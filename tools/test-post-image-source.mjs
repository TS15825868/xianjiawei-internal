import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {updatePost} from '../src/worker.js';
import {validateMergedWrite} from '../src/authority-entry.js';
import {fingerprint} from '../src/publishing-review-gate-entry.js';

const id='isolated-image-source';
const oldUrl='https://example.invalid/nov25-composite.webp';
const newUrl='https://ts15825868.github.io/xianjiawei/images/catalog-owner-final-v20261017/luerong-fen-main.webp?v=20261017-owner-approved-photo-main-v4';
const oldSource='正式鹿茸粉原罐去背原圖等比合成；2026-11-25 標籤清晰度修正；保留原始文字及包裝';
const sourcePending='圖片網址已更新｜來源待確認';
const uploadSource='貼文中心直接上傳｜使用者人工指定';
const profile={email:'isolated@example.invalid',role:'owner'};
const beforeStamp='2026-12-01T00:00:00.000Z';

function harness(t,{source=oldSource}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE social_posts(id TEXT PRIMARY KEY,title TEXT,headline TEXT,copy TEXT,category TEXT,platforms_json TEXT,status TEXT,scheduled_at TEXT,published_at TEXT,approved_by TEXT,approved_at TEXT,updated_at TEXT,image_url TEXT,image_alt TEXT,image_source TEXT,image_width INTEGER,image_height INTEGER,image_bytes INTEGER,image_quality_status TEXT,image_approved INTEGER,media_set_json TEXT);
 CREATE TABLE audit_logs(id TEXT PRIMARY KEY,actor_email TEXT,action TEXT,entity_type TEXT,entity_id TEXT,before_json TEXT,after_json TEXT,ip TEXT);
 CREATE TABLE social_metricool_sync(post_id TEXT);
 CREATE TABLE social_publish_deliveries(post_id TEXT,attempt_count INTEGER,last_attempt_at TEXT,published_at TEXT,remote_id TEXT,status TEXT);
 CREATE TABLE media_assets(id TEXT PRIMARY KEY,bytes INTEGER,width INTEGER,height INTEGER,mime_type TEXT);
 CREATE TABLE original_image_sets(asset_id TEXT PRIMARY KEY,sha256 TEXT,bytes INTEGER);`);
 db.prepare("INSERT INTO social_posts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,'認識鹿茸粉','家常飲食','仙加味鹿茸粉商品認識','商品介紹','["Facebook"]','pending_review',null,null,null,null,beforeStamp,oldUrl,'原圖包裝說明',source,1300,1300,200000,'passed',1,'[]');
 const stmt=(sql,args=[])=>({bind(...params){return stmt(sql,params)},async first(){return db.prepare(sql).get(...args)},async run(){return{meta:{changes:db.prepare(sql).run(...args).changes}}}});
 const env={DB:{prepare:stmt}};
 const read=()=>db.prepare('SELECT * FROM social_posts WHERE id=?').get(id);
 const request=body=>new Request('https://isolated.example.invalid/api/posts/'+id,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const save=async body=>{
  const req=request(body);
  const rejected=await validateMergedWrite(req,env);
  if(rejected)return rejected;
  return updatePost(req,env,profile,id);
 };
 return{read,save,db};
}
test('UI-shaped replacement binds neutral current provenance, clears approval, and persists new size and fingerprint',async t=>{
 const h=harness(t);const before=h.read();const oldFingerprint=await fingerprint(before);
 const res=await h.save({image_url:newUrl,image_alt:'鹿茸粉正式包裝原圖',image_width:1500,image_height:1500,image_bytes:310000});
 assert.equal(res.status,200,await res.clone().text());
 const current=await res.json(),row=h.read();
 assert.equal(current.image_url,newUrl);assert.equal(row.image_source,sourcePending);assert.equal(current.image_source,sourcePending);
 assert.equal(row.image_alt,'鹿茸粉正式包裝原圖');assert.deepEqual([row.image_width,row.image_height,row.image_bytes],[1500,1500,310000]);
 assert.equal(row.status,'draft');assert.equal(row.image_approved,0);assert.equal(row.approved_at,null);assert.equal(row.image_quality_status,'clear');
 assert.notEqual(row.updated_at,beforeStamp);assert.notEqual(await fingerprint(row),oldFingerprint);
 assert.equal(current.auto_publish,false);assert.equal(current.auto_approve,false);
});
test('a copy-only edit and same URL after whitespace normalization preserve source',async t=>{
 const h=harness(t);
 for(const patch of [{copy:'仙加味鹿茸粉商品介紹更新'},{image_url:'  '+oldUrl+'  ',copy:'仙加味鹿茸粉商品介紹再次更新'}]){
  const result=await h.save(patch);assert.equal(result.status,200,await result.clone().text());assert.equal(h.read().image_source,oldSource);
 }
});
test('explicit uploaded provenance survives replacement; omitted source later does not overwrite it',async t=>{
 const h=harness(t);const url='https://isolated.example.invalid/media/IMG-test';
 assert.equal((await h.save({image_url:url,image_source:uploadSource,image_width:1500,image_height:1500,image_bytes:9000})).status,200);
 assert.equal(h.read().image_source,uploadSource);
 assert.equal((await h.save({copy:'仙加味鹿茸粉商品介紹'})).status,200);assert.equal(h.read().image_source,uploadSource);
});
test('clearing the URL removes old provenance rather than asserting an official source',async t=>{
 const h=harness(t);
 assert.equal((await h.save({image_url:'',image_width:0,image_height:0,image_bytes:0})).status,200);
 assert.equal(h.read().image_source,'未指定圖片');
});
test('a retired previous source does not prevent replacing the image but a new explicit retired source remains blocked',async t=>{
 const h=harness(t,{source:'deprecated-reference-only'});
 assert.equal((await h.save({copy:'仙加味鹿茸粉商品介紹'})).status,400);
 assert.equal((await h.save({image_url:newUrl,image_source:'deprecated-reference-only'})).status,400);
 assert.equal(h.read().image_url,oldUrl);
 assert.equal((await h.save({image_url:newUrl,image_alt:'鹿茸粉正式包裝'})).status,200);
 assert.equal(h.read().image_source,sourcePending);
});
test('same image with explicit corrected source supports evidence correction without claiming approval',async t=>{
 const h=harness(t);assert.equal((await h.save({image_url:oldUrl,image_source:'使用者指定原圖'})).status,200);
 assert.equal(h.read().image_source,'使用者指定原圖');assert.equal(h.read().image_approved,0);assert.equal(h.read().status,'draft');
});

test('complete carousel still binds authoritative first original and rejects a later single-image edit',async t=>{
 const h=harness(t);
 const media=[1,2].map(i=>({id:'IMG-ORIG-00000000-0000-4000-8000-00000000000'+i,sha256:String(i).repeat(64),alt:'仙加味鹿茸粉原圖第'+i+'張'}));
 for(const img of media){
  h.db.prepare('INSERT INTO media_assets VALUES(?,?,?,?,?)').run(img.id,280000,1500,1500,'image/webp');
  h.db.prepare('INSERT INTO original_image_sets VALUES(?,?,?)').run(img.id,img.sha256,280000);
 }
 const res=await h.save({expected_updated_at:beforeStamp,media_set:media,image_url:newUrl});
 assert.equal(res.status,200,await res.clone().text());
 const row=h.read();assert.equal(row.image_source,uploadSource);assert.ok(row.image_url.endsWith(media[0].id));
 assert.deepEqual(JSON.parse(row.media_set_json).map(x=>x.id),media.map(x=>x.id));
 assert.equal((await h.save({image_url:newUrl})).status,409);
 assert.deepEqual(h.read(),row);
});
