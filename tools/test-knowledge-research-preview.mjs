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
