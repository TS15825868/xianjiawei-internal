import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {planConversationSeeds,verifyStatement,verifyResults,assertDailyD1Budget,seedProjection} from './conversation-seed-scope.mjs';

const topic=(id, overrides={})=>({id,seedToReview:false,title:'生活聊天',headline:'生活',copy:'句一\n句二',imageAlt:'我的圖',platforms:['Facebook','Instagram'],...overrides});
const bank=(...topics)=>({topics});
test('metadata, reordering, removed topics, and equivalent platform or copy formatting never seed',()=>{
  const before={...bank(topic('a'),topic('b'),topic('c')),version:'old'};
  const after={...bank(topic('b',{season:'new',platforms:['Facebook','Instagram','Threads'],copy:'句一\\n句二'}),topic('a',{knowledgePolicy:'new'})),version:'new'};
  assert.deepEqual(planConversationSeeds(before,after),{changedIds:[],removedIds:['XJW-CONV-c']});
});
test('new or semantically changed topics seed in a bounded exact subset',()=>{
  assert.deepEqual(planConversationSeeds(bank(topic('base'),topic('same')),bank(topic('same'),topic('base',{copy:'新版'}),topic('new'))).changedIds,['XJW-CONV-base','XJW-CONV-new']);
  assert.throws(()=>planConversationSeeds(bank(topic('base')),bank(...Array.from({length:11},(_,i)=>topic('new-'+i)))));
  assert.throws(()=>planConversationSeeds(bank(topic('base')),bank(topic('a',{seedToReview:true}))));
  assert.throws(()=>planConversationSeeds(bank(topic('base')),bank(topic('a'),topic('A'))));
  assert.deepEqual(seedProjection(topic('a',{platforms:[]})).platforms,['Facebook','Instagram','Threads']);
});
test('manual partial retry cannot select unchanged or out-of-scope topics',()=>{
  const before=bank(topic('keep')),after=bank(topic('keep'),...Array.from({length:12},(_,i)=>topic('delta-'+i)));
  assert.deepEqual(planConversationSeeds(before,after,{onlyIds:['XJW-CONV-delta-2']}).changedIds,['XJW-CONV-delta-2']);
  assert.throws(()=>planConversationSeeds(before,after,{onlyIds:['XJW-CONV-keep']}));
  assert.throws(()=>planConversationSeeds(before,after,{onlyIds:['XJW-CONV-delta-2','XJW-CONV-notthere']}));
});
test('verifies all exact IDs, protecting archived rows and requiring a healthy draft',()=>{
  const ids=['XJW-CONV-a','XJW-CONV-b'];
  const sql=verifyStatement(ids);
  assert.match(sql,/WHERE id IN/);
  assert.match(sql,/XJW-CONV-a/);
  assert.doesNotMatch(sql,/COUNT|LIKE/i);
  assert.throws(()=>verifyStatement(['XJW-CONV-a%']));
  const a={id:ids[0],status:'draft',platforms_json:'["Facebook","Instagram","Threads"]',has_literal_newline:0};
  const b={id:ids[1],status:'archived',platforms_json:'[]',has_literal_newline:0};
  assert.deepEqual(verifyResults([{results:[a,b]}],ids),{matched:2,verifiedDrafts:1,retainedNonDrafts:1});
  for(const bad of [[a],[a,a],[{...a,status:''},b],[{...a,platforms_json:'[]'},b],[{...a,has_literal_newline:1},b]])assert.throws(()=>verifyResults([{results:bad}],ids));
});
test('quota fails closed when analytics are absent, inaccessible, high, or ambiguous',async()=>{
  const account='a'.repeat(32),now=new Date('2026-12-05T03:00:00Z');
  const fake=groups=>({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:groups}]}},errors:[]});
  const makeFetch=(payload,ok=true)=>async (_url,init)=>{
    const request=JSON.parse(init.body);
    assert.deepEqual(request.variables,{account,day:'2026-12-05'});
    assert.doesNotMatch(request.query,/databaseId/);
    assert.match(request.query,/\$account: string!/);
    return {ok,json:async()=>payload};
  };
  const f=(payload,ok=true)=>assertDailyD1Budget({account,token:'fixture',now,fetcher:makeFetch(payload,ok)});
  assert.deepEqual(await f(fake([{sum:{rowsRead:5000,rowsWritten:100}}])),{day:'2026-12-05',rowsRead:5000,rowsWritten:100});
  for(const groups of [[],[{},{}],[{sum:{rowsRead:4_000_000,rowsWritten:100}}],[{sum:{rowsRead:200,rowsWritten:100_000}}],[{sum:{rowsRead:'200',rowsWritten:1000}}]])await assert.rejects(()=>f(fake(groups)));
  await assert.rejects(()=>f({},false));
  await assert.rejects(()=>f({...fake([{sum:{rowsRead:1,rowsWritten:1}}]),errors:[{message:'invalid'}]}));
});
test('production trigger is limited to bank changes and both access steps depend on actionable main',()=>{
  const workflow=fs.readFileSync(new URL('../.github/workflows/sync-conversation-topic-bank-drafts.yml',import.meta.url),'utf8');
  const push=workflow.split('  push:\n')[1].split('  pull_request:\n')[0];
  assert.match(push,/social-conversation-topic-bank-current\.json/);
  assert.doesNotMatch(push,/sync-conversation|\.mjs/);
  assert.equal((workflow.match(/github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main' && steps\.plan\.outputs\.actionable == 'true'/g)||[]).length,4);
  assert.doesNotMatch(workflow,/SELECT COUNT|id LIKE|active<40/);
  assert.match(workflow,/\n  queue: max\n/);
  assert.match(workflow,/\n  cancel-in-progress: false\n/);
  assert.match(workflow,/if grep -qE[^\n]+; then[\s\S]*?exit 1[\s\S]*?test "\$\?" -eq 1/);
});
