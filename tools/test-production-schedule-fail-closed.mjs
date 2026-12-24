import fs from 'node:fs';
import assert from 'node:assert/strict';

// Isolated executable test: no Cloudflare credentials, database, API or posting.
let source=fs.readFileSync(new URL('../src/production-entry.js',import.meta.url),'utf8');
const replacements=[
  ["import app,{scheduledPublicationGate} from './publishing-review-gate-entry.js';",
   "const app={scheduled:async()=>{globalThis.__scheduleSafety.forwarded++}};const scheduledPublicationGate=async()=>{if(globalThis.__scheduleSafety.failReview)throw Error('temporary review storage failure');return globalThis.__scheduleSafety.review;};"],
  ["import { withPartialPublicReceiptHolds } from './external-published-receipt-holds.js';",
   "const withPartialPublicReceiptHolds=async()=>{throw Error('scheduled path must not load presentation hold data')};"],
  ["import { keepLineWarm } from './flexible-publish-entry.js';",
   "const keepLineWarm=async()=>{globalThis.__scheduleSafety.lineWarmed++};"],
  ["import { createRemoteJWKSet, jwtVerify } from 'jose';",
   "const createRemoteJWKSet=()=>null;const jwtVerify=async()=>{throw Error('not used')};"],
  ["import { publisherConfiguration } from './social-publisher.js';",
   "const publisherConfiguration=()=>({});"],
  ["import { checkD1, runReadiness, probePlatforms, blockingPlatformFailures, VERSION as READINESS_VERSION } from './system-readiness.js';",
   "const checkD1=async()=>({ok:!globalThis.__scheduleSafety.failHealth,error:'isolated'});const runReadiness=async()=>({});const probePlatforms=async()=>{globalThis.__scheduleSafety.probes++;return{}};const blockingPlatformFailures=()=>[];const READINESS_VERSION='isolated';"]
];
for(const [from,to] of replacements){
  assert.equal(source.split(from).length,2,'Missing expected import boundary: '+from);
  source=source.replace(from,to);
}
const {default:production}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

function scenario({failHealth=false,failQuery=false,failUpdate=false,failReview=false,review={ok:true},due=[],externalOwned=[]}={}){
 const state={failHealth,failQuery,failUpdate,failReview,review,due,externalOwned,forwarded:0,lineWarmed:0,probes:0,writes:0};
 globalThis.__scheduleSafety=state;
 const DB={prepare(sql){return{
   bind(){return this},
   async all(){
     if(!sql.includes('FROM social_posts WHERE status=\'scheduled\''))throw Error('Unexpected SQL');
     if(state.failQuery)throw Error('database read unavailable');
     assert.match(sql,/NOT EXISTS\(SELECT 1 FROM social_metricool_sync WHERE post_id=social_posts.id\)/,'Native preflight must exclude external-owned schedules');
     return {results:state.due.filter(row=>!state.externalOwned.includes(row.id))};
   },
   async run(){
     state.writes++;
     if(state.failUpdate)throw Error('database write unavailable');
     return {meta:{changes:1}};
   }
 };}};
 return {state,env:{DB}};
}
async function exercise(options,{scheduledTime=Date.parse('2026-10-26T00:00:00Z')}={}){
 const {state,env}=scenario(options);
 const tasks=[];
 await production.scheduled({scheduledTime},env,{waitUntil:promise=>{tasks.push(promise)}});
 await Promise.all(tasks);
 return state;
}
{
 const a=await exercise({failQuery:true});
 assert.equal(a.forwarded,0,'Failed review query must not invoke publisher');
 assert.equal(a.probes,0,'Failed review query must not proceed to platform probe');
 assert.equal(a.lineWarmed,1,'Independent LINE keep-warm must remain available');
}
{
 const a=await exercise({due:[{id:'not-approved',status:'scheduled'}],review:{ok:false,reason:'missing review'},failUpdate:true});
 assert.equal(a.forwarded,0,'Unquarantined invalid review must never publish');
 assert.equal(a.probes,0,'Failed quarantine write must stop before publisher readiness');
}
{
 const a=await exercise({failHealth:true});
 assert.equal(a.forwarded,0,'Unhealthy D1 must not invoke publisher');
 assert.equal(a.probes,0,'Unhealthy D1 must not probe publishing');
}
{
 const a=await exercise({due:[]});
 assert.equal(a.forwarded,0,'An idle cron must not enter publishing');
 assert.equal(a.probes,0,'An idle cron must not probe Meta, LINE or Google');
 assert.equal(a.lineWarmed,1,'The production wrapper keeps one LINE heartbeat');
}
{
 const a=await exercise({due:[{id:'invalid',status:'scheduled'}],review:{ok:false,reason:'missing review'}});
 assert.equal(a.forwarded,0,'Quarantined-only due posts must not reach the publisher');
 assert.equal(a.probes,0,'Quarantined-only due posts must not probe providers');
}
{
 const a=await exercise({due:[{id:'approved',status:'scheduled'}],review:{ok:true}});
 assert.equal(a.forwarded,1,'Healthy, reviewed schedule retains normal behavior');
 assert.equal(a.probes,1,'Valid schedules still check current provider health');
}
{
 const a=await exercise({due:[]},{scheduledTime:Date.parse('2026-10-26T00:02:00Z')});
 assert.equal(a.forwarded,0,'No reviewed posts means no publisher calls on non-heartbeat minute');
 assert.equal(a.lineWarmed,0,'Do not wake Render LINE on every cron minute');
}
{
 const a=await exercise({due:[{id:'valid-schedule',status:'scheduled',scheduled_at:'2026-10-26T00:00:00Z'}],failReview:true});
 assert.equal(a.writes,0,'Temporary review storage failure must preserve the existing schedule and approval');
 assert.equal(a.forwarded,0,'Unable to verify approval must not publish');
 assert.equal(a.probes,0,'Failed review read must not invoke provider probes');
 assert.equal(a.lineWarmed,1,'Independent LINE keep-warm remains available');
}
{
 const a=await exercise({due:[{id:'external-schedule',status:'scheduled'}],externalOwned:['external-schedule'],review:{ok:false}});
 assert.equal(a.writes,0,'Externally owned schedule must not be quarantined or changed');
 assert.equal(a.forwarded,0,'Externally owned schedule must not enter native publisher');
 assert.equal(a.probes,0,'Externally owned-only due work needs no native provider probe');
}
{
 const a=await exercise({due:[{id:'external-schedule',status:'scheduled'},{id:'native-schedule',status:'scheduled'}],externalOwned:['external-schedule'],review:{ok:true}});
 assert.equal(a.writes,0,'Existing external and valid native schedules remain intact');
 assert.equal(a.forwarded,1,'Independent native schedule may still proceed');
}
delete globalThis.__scheduleSafety;
console.log('PASS scheduled publication fails closed on review lookup/quarantine write/D1 failures, retains five-minute LINE keep-warm and one-minute reviewed schedule routing; no external requests');
