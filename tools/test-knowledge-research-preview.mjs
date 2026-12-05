import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync(new URL('../assets/js/publishing-content-guidance-v20260814.js',import.meta.url),'utf8');
const bank=JSON.parse(fs.readFileSync(new URL('../assets/data/hanfang-knowledge-topic-bank.json',import.meta.url),'utf8'));
const context={window:{},document:{readyState:'loading',documentElement:{},addEventListener(){}},MutationObserver:class{observe(){}}};
vm.runInNewContext(src,context);
const g=context.window.XJWPublishingContentGuidance;
test('knowledge topics stay separate from ready-to-use and holiday topics',()=>{
 assert.ok(bank.topics.length>0);
 for(const topic of bank.topics){
  assert.equal(topic.seedToReview,false);
  assert.equal(topic.requiresSourceVerification,true);
  assert.equal(g.topicTiming(topic).kind,'knowledge');
 }
});
test('existing original briefs can be viewed without changing publication state',()=>{
 const ready=bank.topics.filter(t=>g.knowledgeResearch(t));
 assert.ok(ready.length>0);
 for(const topic of ready){
  const b=g.knowledgeResearch(topic),markup=g.researchPreviewMarkup(topic);
  assert.ok(b.draft.length>0);
  assert.match(markup,/未核准、未配正式圖片、未排程/);
  assert.match(markup,/不建立貼文/);
  if(b.sourceUrl){
   assert.ok(fs.existsSync(new URL('../'+topic.researchBrief.sourceReceipt,import.meta.url)));
   assert.match(markup,/noopener noreferrer/);
  }
 }
});
test('unknown and unapproved research data do not become publish actions or unsafe HTML',()=>{
 const t={requiresSourceVerification:true,researchBrief:{reviewStatus:'research_draft_not_approved',draft:'<img src=x onerror=alert(1)>',sourceReceipt:'../../secret'}};
 assert.equal(g.knowledgeResearch(t).sourceUrl,'');
 assert.doesNotMatch(g.researchPreviewMarkup(t),/<img|href=/);
 assert.match(g.researchPreviewMarkup(t),/&lt;img/);
 assert.equal(g.knowledgeResearch({...t,researchBrief:{...t.researchBrief,reviewStatus:'approved'}}),null);
 assert.equal(g.knowledgeResearch({requiresSourceVerification:false}),null);
 assert.match(src,/if\(topic\?\.requiresSourceVerification===true\)\{openKnowledgeResearch\(topic\);return;\}/);
});

// Research records are provenance, never publication authorization.
test('research brief provenance remains traceable and non-publishing',()=>{
 const ids=new Set();
 for(const topic of bank.topics){
  assert.ok(typeof topic.id==='string'&&topic.id.trim());
  assert.ok(!ids.has(topic.id),'Duplicate topic id: '+topic.id);ids.add(topic.id);
  const b=topic.researchBrief;if(!b)continue;
  assert.equal(b.reviewStatus,'research_draft_not_approved');
  assert.equal(topic.seedToReview,false);
  assert.equal(topic.requiresSourceVerification,true);
  for(const key of ['angle','draft','imageRequirements','verification'])assert.ok(typeof b[key]==='string'&&b[key].trim(),topic.id+' missing '+key);
  assert.ok(g.knowledgeResearch(topic)?.sourceUrl,topic.id+' missing traceable research receipt');
  const url=new URL('../'+b.sourceReceipt,import.meta.url);
  assert.ok(fs.existsSync(url));
  if(!b.sourceReceipt.endsWith('.json'))continue;
  const record=JSON.parse(fs.readFileSync(url,'utf8'));
  assert.equal(record.releaseAllowed,false);
  assert.ok(record.topicIds.includes(topic.id));
  assert.match(record.checkedDate,/^20\d{2}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(b.sourceIds)&&b.sourceIds.length>0);
  assert.equal(new Set(record.sources.map(s=>s.id)).size,record.sources.length);
  for(const id of b.sourceIds){
   const source=record.sources.find(s=>s.id===id);
   assert.ok(source,topic.id+' references missing source '+id);
   assert.equal(new URL(source.url).protocol,'https:');
   assert.ok(source.access&&source.rights);
   if(source.type==='public-social')assert.equal(source.supports.length,0,'Social inspiration cannot silently become official factual evidence');
  }
 }
});

test('practical food guidance covers the entire knowledge pool without making it publishable',()=>{
 const policy=bank.editorialPolicy.practicalFoodUse;
 for(const term of ['首次少量','沖泡水量','食用次數','開封保存期限','未知數據不猜','個別食療建議'])assert.ok(policy.includes(term),term);
 assert.ok(bank.editorialPolicy.practicalFoodUseReviewFields.length>=10);
 assert.ok(bank.topics.find(t=>t.id==='hanfang-knowledge-029').researchBrief);
 for(const t of bank.topics)assert.equal(t.seedToReview,false);
});
