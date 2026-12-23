import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {enqueueMetricool} from '../src/metricool-sync.js';

const now=new Date('2026-12-23T16:00:00Z');
const future='2027-01-05T10:00:00+08:00',expected='2027-01-05T02:00:00.000Z';
const orig='2026-12-25T02:00:00.000Z',oldStamp='2026-12-23T15:00:00Z',oldGate='2026-12-23T14:50:00Z';
const owner='owner@example.com',uuid='b6480395-e071-452e-bbda-e5b6e50331f4';
const id='isolated-date-test',fp='verified-current-fingerprint';
const schema=`
 CREATE TABLE social_posts(id TEXT PRIMARY KEY,status TEXT,scheduled_at TEXT,updated_at TEXT,approved_by TEXT,approved_at TEXT,published_at TEXT,image_approved INTEGER,copy TEXT,image_url TEXT,platforms_json TEXT,title TEXT);
 CREATE TABLE social_metricool_sync(post_id TEXT PRIMARY KEY,metricool_id INTEGER,uuid TEXT UNIQUE,publication_at TEXT,content_fingerprint TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'pending_review',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',template_json TEXT NOT NULL DEFAULT '{}',lease_until TEXT,last_sync_at TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE social_metricool_control(setting_key TEXT PRIMARY KEY,setting_value TEXT);
 CREATE TABLE social_metricool_evidence(batch TEXT,post_id TEXT,evidence_json TEXT,before_json TEXT,verified_at TEXT,created_at TEXT,PRIMARY KEY(batch,post_id));
 CREATE TABLE social_post_review_gates(post_id TEXT PRIMARY KEY,content_fingerprint TEXT,reviewed_at TEXT,reviewed_by TEXT,copy_image_match INTEGER);
 CREATE TABLE social_publish_deliveries(post_id TEXT,attempt_count INTEGER,last_attempt_at TEXT,published_at TEXT,remote_id TEXT,status TEXT);
 CREATE TABLE audit_logs(id TEXT PRIMARY KEY,actor_email TEXT,action TEXT,entity_type TEXT,entity_id TEXT,before_json TEXT,after_json TEXT,ip TEXT);
`;
function harness(t,{postStatus='approved',postDate=null,alter=()=>{},beforeBatch=()=>{}}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(schema);
 const row={id,status:postStatus,scheduled_at:postDate,updated_at:oldStamp,approved_by:owner,approved_at:oldGate,published_at:null,image_approved:1,copy:'單人份味噌豆腐湯的準備方式，先用少量味噌，嚐過再加。',image_url:'https://example.com/recipe.jpg',platforms_json:'["Facebook","Instagram","Threads"]',title:'一人份味噌湯'};
 db.prepare('INSERT INTO social_posts VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(row));
 db.prepare('INSERT INTO social_post_review_gates VALUES (?,?,?,?,?)').run(id,fp,oldGate,owner,1);
 db.prepare("INSERT INTO social_metricool_sync(post_id,uuid,publication_at,content_fingerprint,state,updated_at) VALUES (?,?,?,?,'awaiting_work',?)").run(id,uuid,orig,fp,oldStamp);
 alter(db);
 const stmt=(sql,args=[])=>({sql,args,bind(...params){return stmt(sql,params)},async first(){return db.prepare(sql).get(...args)},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:{changes:db.prepare(sql).run(...args).changes}}}});
 const DB={prepare:stmt,async batch(statements){beforeBatch(db);db.exec('BEGIN');try{const results=statements.map(s=>({meta:{changes:db.prepare(s.sql).run(...s.args).changes}}));db.exec('COMMIT');return results}catch(error){db.exec('ROLLBACK');throw error}}};
 const checks={gateState:async()=>({ok:true,reviewer_type:'HUMAN',reviewed_at:oldGate,reviewed_by:owner,fingerprint:fp}),fingerprint:async()=>fp};
 const reschedule=(at=future)=>enqueueMetricool({DB},row,checks,now,{scheduleAt:at,actorEmail:owner});
 const read=()=>({post:db.prepare("SELECT status,scheduled_at,updated_at FROM social_posts WHERE id=?").get(id),queue:db.prepare("SELECT uuid,publication_at,metricool_id,state,updated_at FROM social_metricool_sync WHERE post_id=?").get(id),audit:db.prepare("SELECT * FROM audit_logs").all()});
 return{db,reschedule,read};
}
test('首次指定日期與原待送出UUID一起更新，不冒充外部排程',async t=>{
 const h=harness(t);const r=await h.reschedule();assert.equal(r.ok,true);assert.equal(r.externalScheduled,false);assert.equal(r.scheduled_at,expected);
 const {post,queue,audit}=h.read();assert.equal(post.status,'scheduled');assert.equal(post.scheduled_at,expected);assert.equal(queue.publication_at,expected);assert.equal(queue.uuid,uuid);assert.equal(queue.metricool_id,null);assert.equal(queue.state,'awaiting_work');assert.equal(audit.length,1);assert.equal(JSON.parse(audit[0].before_json).publication_at,orig);
});
test('已本地排程的未送出候選也可同步改期',async t=>{
 const h=harness(t,{postStatus:'scheduled',postDate:orig});assert.equal((await h.reschedule()).ok,true);assert.equal(h.read().post.scheduled_at,expected);assert.equal(h.read().queue.publication_at,expected);
});
for(const [name,alter] of [
 ['有正式遠端ID',d=>d.exec("UPDATE social_metricool_sync SET metricool_id=123")],
 ['遠端格式UUID但尚無ID',d=>d.exec("UPDATE social_metricool_sync SET uuid='-123456789'")],
 ['正在持有租約',d=>d.exec("UPDATE social_metricool_sync SET lease_until='2026-12-23T16:10:00Z'")],
 ['已有嘗試',d=>d.exec("UPDATE social_metricool_sync SET attempts=1")],
 ['有外部同步時間',d=>d.exec("UPDATE social_metricool_sync SET last_sync_at='2026-12-23T14:00:00Z'")],
 ['已取得發送回執',d=>d.prepare("INSERT INTO social_publish_deliveries VALUES (?,1,?,NULL,'remote','sending')").run(id,oldStamp)],
 ['排程版本失效',d=>d.exec("UPDATE social_metricool_sync SET content_fingerprint='old'")],
 ['原核准已撤回',d=>d.exec("DELETE FROM social_post_review_gates")],
 ['同日碰撞',d=>d.prepare("INSERT INTO social_metricool_sync(post_id,uuid,state,publication_at) VALUES ('other','other-uuid','scheduled',?)").run(expected)],
 ['免費額度不足',d=>{for(let i=0;i<6;i++)d.prepare("INSERT INTO social_metricool_sync(post_id,uuid,state,publication_at) VALUES(?,?,'scheduled',?)").run('other'+i,'other'+i,'2027-01-'+String(10+i).padStart(2,'0')+'T02:00:00Z')}]
]){
 test(name+'不得更動排程',async t=>{const h=harness(t,{alter});const before=h.read();const r=await h.reschedule();assert.equal(r.ok,false);assert.deepEqual(h.read(),before)});
}
for(const [name,beforeBatch]of[
 ['並行取得正式ID',d=>d.exec("UPDATE social_metricool_sync SET metricool_id=789,uuid='external-uuid',state='scheduled'")],
 ['並行取得租約',d=>d.exec("UPDATE social_metricool_sync SET lease_until='2026-12-23T16:10:00Z'")],
 ['並行變更核准',d=>d.exec("UPDATE social_posts SET approved_by='different@example.com'")],
 ['並行加入同日候選',d=>d.prepare("INSERT INTO social_metricool_sync(post_id,uuid,state,publication_at) VALUES('new-other','new-other','scheduled',?)").run(expected)]
]){
 test(name+'前後CAS不覆蓋',async t=>{const h=harness(t,{beforeBatch});const r=await h.reschedule();assert.equal(r.ok,false);const {post,queue,audit}=h.read();assert.equal(post.scheduled_at,null);assert.equal(queue.publication_at,orig);assert.equal(audit.length,0)});
}
test('過去與無時區日期拒絕且原資料不變',async t=>{
 const h=harness(t);let before=h.read();for(const date of ['2025-01-01T10:00:00Z','2027-01-05T10:00','bad',''])assert.equal((await h.reschedule(date)).ok,false);assert.deepEqual(h.read(),before)
});
