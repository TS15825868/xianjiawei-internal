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

test('topic picker starts with every category for native pointer or keyboard click',()=>{
 const rows=[['now','紅棗日常'],['weather','紅棗天氣'],['knowledge','紅棗文化'],['knowledge','銀耳文化']];
 for(const filter of [undefined,'all',{type:'click',detail:1},{type:'click',detail:0}]){
  assert.equal(rows.filter(([kind,text])=>g.topicMatchesFilter(kind,text,filter,'')).length,4);
 }
 assert.match(src,/button\.addEventListener\('click',\(\)=>openTopics\(\)\)/);
});
test('topic category and search intersect, and excluded buttons are actually hidden despite button CSS',()=>{
 const rows=[['now','紅棗日常'],['weather','紅棗天氣'],['knowledge','紅棗文化'],['knowledge','銀耳文化']];
 const select=(kind,query)=>rows.filter(([k,t])=>g.topicMatchesFilter(k,t,kind,query)).map(([,title])=>title);
 assert.deepEqual(select('knowledge',''),['紅棗文化','銀耳文化']);
 assert.deepEqual(select('knowledge','紅棗'),['紅棗文化']);
 assert.deepEqual(select('weather','紅棗'),['紅棗天氣']);
 assert.deepEqual(select('knowledge','不存在'),[]);
 assert.deepEqual(select('all','紅棗'),['紅棗日常','紅棗天氣','紅棗文化']);
 assert.equal(g.topicMatchesFilter('knowledge','Ingredient ABC','knowledge','  abc  '),true);
 assert.match(src,/button\.hidden=!topicMatchesFilter\(button\.dataset\.topicKind,button\.dataset\.topicSearchText,activeKind,q\)/);
 assert.match(src,/button\.style\.display=button\.hidden\?'none':''/);
 assert.match(src,/search\.addEventListener\('input',applyFilters\)/);
 assert.match(src,/data-topic-filter===activeKind|button\.dataset\.topicFilter===activeKind/);
});
test('research preview restores the current filter and query rather than creating a post',()=>{
 assert.match(src,/const priorFilter=root\.querySelector\('\[data-topic-filter\]\[aria-pressed="true"\]'\)\?\.dataset\.topicFilter/);
 assert.match(src,/const priorQuery=root\.querySelector\('\[data-topic-search\]'\)\?\.value/);
 assert.match(src,/openTopics\(priorFilter,priorQuery\)/);
 assert.match(src,/search\.value=String\(initialQuery\|\|''\)/);
 const publishing=fs.readFileSync(new URL('../publishing.html',import.meta.url),'utf8');
 assert.match(publishing,/publishing-content-guidance-v20260814\.js\?v=20270103-topic-alias-v12/);
});

test('display only groups the verified chrysanthemum naming duplicate and keeps raw topic records',()=>{
 const original=JSON.stringify(bank.topics);
 const groups=g.topicDisplayGroups(bank.topics);
 assert.equal(groups.length,bank.topics.length-1);
 const group=groups.find(row=>row.topic.id==='hanfang-knowledge-001');
 assert.equal(group.aliases.length,1);
 assert.equal(group.aliases[0].id,'hanfang-knowledge-049');
 assert.equal(groups.some(row=>row.topic.id==='hanfang-knowledge-049'),false);
 assert.equal(groups.filter(row=>row.aliases.length).length,1);
 // These nearby subjects still have different editorial questions and must remain distinct.
 for(const id of ['002','003','008','013','015','025','027','030','031','047','048']){
   assert.ok(groups.some(row=>row.topic.id==='hanfang-knowledge-'+id),id);
 }
 assert.equal(bank.topics.find(t=>t.id==='hanfang-knowledge-049').requiresSourceVerification,true);
 assert.equal(JSON.stringify(bank.topics),original,'display grouping must not change source records');
 assert.equal(g.topicTiming(group.topic).kind,'knowledge');
 assert.equal(group.topic.seedToReview,false);
 assert.match(g.researchPreviewMarkup(group.topic),/未核准、未配正式圖片、未排程/);
});
test('canonical and original alias IDs and exact title remain searchable without duplicate cards',()=>{
 const groups=g.topicDisplayGroups(bank.topics);
 const search=(kind,query)=>groups.filter(row=>g.topicMatchesFilter(g.topicTiming(row.topic).kind,g.topicDisplaySearchText(row),kind,query));
 for(const query of ['hanfang-knowledge-049','不同菊花商品名稱怎麼看？','hanfang-knowledge-001','菊花常見商品名稱與品種如何區分？']){
  const results=search('knowledge',query);
  assert.equal(results.length,1,query);
  assert.equal(results[0].topic.id,'hanfang-knowledge-001');
 }
 assert.equal(search('now','hanfang-knowledge-049').length,0);
 const chrysanthemum=search('knowledge','菊花');
 assert.ok(chrysanthemum.some(row=>row.topic.id==='hanfang-knowledge-002'),'distinct quality/cooking topic remains');
 assert.equal(chrysanthemum.filter(row=>row.aliases.length).length,1);
 assert.match(src,/topicDisplayGroups\(sortedTopics\(\)\)/);
 assert.match(src,/topicDisplaySearchText\(\{topic,aliases\}\)/);
 assert.match(src,/applyTopic\(ordered\[Number\(n\.dataset\.topicIndex\)\]\.topic\)/);
});
test('a changed intent, independent work, or absent/ambiguous canonical record is never hidden',()=>{
 const t=bank.topics.find(x=>x.id==='hanfang-knowledge-001'),a=bank.topics.find(x=>x.id==='hanfang-knowledge-049');
 for(const changed of [{...a,title:'菊花乾燥保存方式'},{...a,copy:'新研究'},{...a,imageUrl:'https://example.test/new.png'},
   {...a,researchBrief:{...t.researchBrief}},{...a,requiresTaiwanRegulatoryReview:true},{...a,newReviewMetadata:'retain'},{...a,seedToReview:true}]){
  const groups=g.topicDisplayGroups([t,changed]);
  assert.equal(groups.length,2);
  assert.equal(groups.find(group=>group.topic===changed).aliases.length,0);
 }
 assert.equal(g.topicDisplayGroups([{...t,researchBrief:null},a]).length,2);
 assert.equal(g.topicDisplayGroups([{...t,title:'新題'},a]).length,2);
 assert.equal(g.topicDisplayGroups([a]).length,1);
 assert.equal(g.topicDisplayGroups([t,t,a]).length,3);
});
