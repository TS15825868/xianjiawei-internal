import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {foodPlannerApi,foodPlannerApiPath,checkFoodPlannerOwner,validatePlannerEntry,validatePlannerImport,plannerFields} from '../src/food-planner.js';

const root='https://test.invalid',api=root+foodPlannerApiPath;
const owner=async()=>({role:'owner',active:1});
const viewer=async()=>({role:'viewer',active:1});
const schema=fs.readFileSync(new URL('../docs/cloudflare-food-planner-schema.sql',import.meta.url),'utf8');
const mk=(id='fixture-1',title='示範測試一',additional={})=>({
 id,revision:0,...Object.fromEntries(plannerFields.map(k=>[k,''])),
 title,kind:'食材圖鑑',schedule:'企劃建議',review:'待審閱',priority:'中',...additional
});
// Use genuine isolated SQLite constraints and transaction rollback, never Cloudflare or network.
function fixture(provision=true){
 const sql=new DatabaseSync(':memory:');if(provision)sql.exec(schema);
 const stats={queries:[],batches:0};
 const wrap=(query,args=[])=>({query,args,bind(...a){return wrap(query,a)},async all(){stats.queries.push(query);return{results:sql.prepare(query).all(...args)}},async run(){stats.queries.push(query);const r=sql.prepare(query).run(...args);return{meta:{changes:Number(r.changes)}}}});
 const env={DB:{prepare:q=>wrap(q),async batch(stmts){
  stats.batches++;sql.exec('BEGIN');try{
   const results=[];for(const s of stmts)results.push(await s.run());sql.exec('COMMIT');return results;
  }catch(error){sql.exec('ROLLBACK');throw error;}
 }}};
 const request=async(method='GET',body=null,opts={})=>{
  const req=new Request(api+(opts.search||''),{method,headers:{
   ...(body?{'content-type':'application/json','origin':root,'x-xjw-food-planner-action':body.action}:{}),...opts.headers
  },...(body?{body:JSON.stringify(body)}:{})});
  const r=await foodPlannerApi(req,opts.env||env,{authenticate:opts.authenticate||owner});return {status:r.status,headers:r.headers,...await r.json()};
 };
 return {env,sql,stats,request};
}
const importBody=entries=>({action:'import',confirm:'preserve-exact-review-only',version:1,entries});
test('permission fails before any planner query, even in maintenance',async()=>{
 const f=fixture();for(const authenticate of [viewer,async()=>({role:'owner',active:0}),async()=>{throw new Error('invalid login')}]){const r=await f.request('GET',null,{authenticate});assert.ok([401,403].includes(r.status));}
 assert.equal((await f.request('GET',null,{env:{...f.env,TEMP_DISABLE_ACCESS:'true'}})).status,423);
 assert.equal((await f.request('POST',{action:'create',entry:mk()},{authenticate:viewer})).status,403);
 assert.equal(f.stats.queries.length,0);
 assert.equal((await checkFoodPlannerOwner(new Request(root+'/food-planner.html'),f.env,viewer)).status,403);
});
test('missing schema is fail-closed and does not create anything',async()=>{
 const f=fixture(false);assert.equal((await f.request()).status,503);
 assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n,0);
 assert.equal(f.stats.queries.some(s=>/CREATE|ALTER|DROP/i.test(s)),false);
});
test('same-origin explicit action and confirmation are enforced before writes',async()=>{
 const f=fixture();const b=importBody([mk()]);
 assert.equal((await f.request('POST',b,{headers:{origin:'https://other.invalid'}})).status,403);
 assert.equal((await f.request('POST',b,{headers:{'x-xjw-food-planner-action':'create'}})).status,400);
 assert.equal((await f.request('POST',{...b,confirm:'wrong'})).status,403);
 assert.equal((await f.request('POST',{action:'publish'})).status,400);
 assert.equal((await f.request('DELETE')).status,405);
 assert.equal((await f.request('POST',b,{headers:{'content-type':'text/plain'}})).status,415);
 assert.equal(f.stats.batches,0);assert.equal(f.stats.queries.length,0);
});
test('import preserves all fields exactly, including optional absence and archived states',async()=>{
 const f=fixture(),rows=[mk('a','測試 A',{revision:2,date:'2027-01-05',schedule:'暫緩／封存',review:'審閱中',visual:'fixture-key',assetLink:'https://example.invalid/private-file',copy:'  with space  ',updated_at:'2026-01-01T01:00:00.000Z'}),mk('b','測試 B',{schedule:'既有正式排程（待回執）',review:'既有審核完成'})];
 const imp=await f.request('POST',importBody(rows));assert.equal(imp.status,201);assert.equal(imp.imported,2);
 const read=await f.request();assert.equal(read.status,200);assert.equal(read.socialPublishing,false);assert.equal(read.headers.get('cache-control'),'private, no-store');assert.deepEqual(read.entries,rows);
 assert.equal(Object.hasOwn(read.entries[1],'updated_at'),false);
 assert.equal(f.stats.batches,1);
});
test('duplicate batch and concurrent-existing conflict rollback entire import; no upsert',async()=>{
 const f=fixture();
 assert.equal((await f.request('POST',importBody([mk('a','A'),mk('a','B')]))).status,400);
 assert.equal((await f.request('POST',importBody([mk('a','A'),mk('b','Ａ！')]))).status,400);
 assert.equal((await f.request('POST',importBody([mk('b','B')]))).status,201);
 const conflicting=await f.request('POST',importBody([mk('a','A'),mk('b','other')]));
 assert.equal(conflicting.status,409);assert.deepEqual((await f.request()).entries,[mk('b','B')]);
 const titleConflict=await f.request('POST',importBody([mk('a','A'),mk('c','Ｂ！')]));
 assert.equal(titleConflict.status,409);assert.deepEqual((await f.request()).entries,[mk('b','B')]);
 const replay=await f.request('POST',importBody([mk('b','B')]));assert.equal(replay.status,409);
});
test('edit CAS and new review-only controls',async()=>{
 const f=fixture();const e=mk();
 assert.equal((await f.request('POST',{action:'create',entry:{...e,schedule:'已發布（已核實）'}})).status,400);
 const create=await f.request('POST',{action:'create',entry:e});assert.equal(create.status,201);assert.equal(create.entry.revision,0);
 const edit=await f.request('POST',{action:'edit',entry:{...create.entry,title:'修訂測試'}});assert.equal(edit.status,200);assert.equal(edit.entry.revision,1);
 const stale=await f.request('POST',{action:'edit',entry:{...create.entry,title:'不得覆蓋'}});assert.equal(stale.status,409);
 assert.equal((await f.request()).entries[0].title,'修訂測試');
 assert.equal((await f.request('POST',{action:'edit',entry:edit.entry,publish:true})).status,400);
});
test('bounded indexed cursor and invalid pagination',async()=>{
 const f=fixture(),records=Array.from({length:27},(_,i)=>mk('n'+String(i).padStart(2,'0'),'fixture '+i));
 assert.equal((await f.request('POST',importBody(records))).status,201);
 const first=await f.request('GET',null,{search:'?limit=25'});assert.equal(first.entries.length,25);
 const second=await f.request('GET',null,{search:'?cursor='+first.nextCursor});assert.equal(second.entries.length,2);assert.equal(second.nextCursor,null);
 assert.deepEqual([...first.entries,...second.entries],records);
 assert.equal((await f.request('GET',null,{search:'?limit=1000'})).status,400);
 assert.equal((await f.request('GET',null,{search:'?q=all'})).status,400);
 const plan=f.sql.prepare("EXPLAIN QUERY PLAN SELECT id,revision,data FROM xjw_food_planner_entries WHERE id>? ORDER BY id LIMIT ?").all('',26);
 assert.ok(plan.some(r=>String(r.detail).includes('SEARCH')&&String(r.detail).includes('INDEX')));
});
test('invalid fields, prototype keys, binary data and oversize bodies fail before writing',async()=>{
 const f=fixture();for(const e of [
  mk('a','A',{uploadedImage:'data:image/jpeg;base64,AAAA'}),mk('a','A',{assetLink:'javascript:alert(1)'}),
  mk('a','A',{assetLink:'https://user:pass@example.invalid/'}),mk('a','A',{date:'2027-02-30'}),
  mk('a','A',{unknown:true}),mk('a','A',{updated_at:'yesterday'}),mk('a','A',{copy:'x'.repeat(9000)})]){
  assert.equal((await f.request('POST',importBody([e]))).status,400);
 }
 const oversize={...importBody(Array.from({length:50},(_,i)=>mk('large'+i,'large '+i,{copy:'字'.repeat(5000)})))};
 assert.equal((await f.request('POST',oversize)).status,413);
 assert.equal(f.stats.queries.length,0);
});
test('private media reference sidecar has limited shape, no fetching, and preserves source rows',async()=>{
 const f=fixture(),rows=[mk('a','A',{visual:'sample',assetLink:'https://example.invalid/original'}),mk('b','B')];
 const media={path:'/media/IMG-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',sha256:'a'.repeat(64),bytes:1000};
 const good=await f.request('POST',{...importBody(rows),mediaReferences:{a:media}});assert.equal(good.status,201);
 const read=await f.request();assert.deepEqual(read.entries,rows);assert.deepEqual(read.mediaReferences,{a:media});
 const edit=await f.request('POST',{action:'edit',entry:{...rows[0],title:'A changed'}});assert.equal(edit.status,200);
 assert.deepEqual((await f.request()).mediaReferences,{a:media});
 const stale=await f.request('POST',{action:'edit',entry:{...rows[0],visual:'stale-change'}});assert.equal(stale.status,409);
 assert.deepEqual((await f.request()).mediaReferences,{a:media});
 const visualEdit=await f.request('POST',{action:'edit',entry:{...edit.entry,visual:'changed-visual'}});assert.equal(visualEdit.status,200);
 assert.deepEqual((await f.request()).mediaReferences,{});
 const f3=fixture();assert.equal((await f3.request('POST',{...importBody(rows),mediaReferences:{a:media}})).status,201);
 const sourceEdit=await f3.request('POST',{action:'edit',entry:{...rows[0],assetLink:'https://example.invalid/new'}});assert.equal(sourceEdit.status,200);
 assert.deepEqual((await f3.request()).mediaReferences,{});
 for(const bad of [{c:media},{a:{...media,path:'https://example.invalid/data'}},{a:{...media,path:'/api/customer-data'}},{a:{...media,sha256:'fake'}},{a:{...media,bytes:99_999_999}},{a:{...media,customer:'no'}}]){
  const f2=fixture();assert.equal((await f2.request('POST',{...importBody(rows),mediaReferences:bad})).status,400);assert.equal(f2.stats.batches,0);
 }
});
test('native UI has no startup/polling request and no actual publication or external fetch',()=>{
 const html=fs.readFileSync(new URL('../food-planner.html',import.meta.url),'utf8');
 const source=html.split('<script>')[1].split('</script>')[0];new Function(source);
 assert.ok(!source.includes('innerHTML'));assert.ok(!source.includes('setInterval('));
 assert.ok(!source.includes('/api/posts'));assert.ok(!source.includes('localStorage'));
 assert.ok(source.includes("render();control();"));assert.ok(!source.includes('load(true);'));
 assert.ok(html.includes('沒有正式發布、排程、刪除或自動核准'));
 const route=fs.readFileSync(new URL('../src/full-system-entry.js',import.meta.url),'utf8');
 assert.ok(route.includes("if(path===foodPlannerApiPath)return foodPlannerApi(request,env,{authenticate:verifyFastAccess})"));
 assert.ok(route.includes('checkFoodPlannerOwner(request,env,verifyFastAccess)'));
 assert.ok(!schema.includes('social_posts'));
});

// Match the exact API allowlist and give actionable guidance before a write.
test('visual code rejects file captions without a database write and allows private ID',async()=>{
 const f=fixture();const e=mk();
 const bad=await f.request('POST',{action:'create',entry:{...e,visual:'私人 Library：圖卡.png'}});
 assert.equal(bad.status,400);assert.equal(bad.code,'invalid_visual_reference');assert.equal(f.stats.queries.length,0);
 const good=await f.request('POST',{action:'create',entry:{...e,visual:'libfile_123abc'}});
 assert.equal(good.status,201);assert.equal(good.entry.visual,'libfile_123abc');
 const wrong=await f.request('POST',{action:'edit',entry:{...good.entry,visual:'中文說明'}});
 assert.equal(wrong.code,'invalid_visual_reference');assert.equal((await f.request()).entries[0].revision,0);
});
test('planner visual field explains valid values and checks before sending',()=>{
 const source=fs.readFileSync(new URL('../food-planner.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0];
 const fn=source.match(/function validVisualCode\(value\)\{[^\n]+\}/)?.[0];assert.ok(fn);
 const valid=new Function(fn+'; return validVisualCode;')();
 for(const value of ['', 'libfile_123abc', 'Visual-01', 'x'.repeat(80)])assert.equal(valid(value),true);
 for(const value of ['文件名.png','id with spaces','a/b','x'.repeat(81),'libfile_abc\n'])assert.equal(valid(value),false);
 assert.ok(source.includes('invalid_visual_reference:visualHelp'));
 assert.ok(source.includes("e.setAttribute('aria-describedby',hint.id)"));
 const verify=source.indexOf('if(!validVisualCode(inp.visual.value))');const submit=source.indexOf("const j=await api('/api/food-planner',{action:r?'edit':'create',entry})");
 assert.ok(verify>=0&&submit>verify);
});

test('planner keeps common search visible and advanced filters collapsed by default',()=>{
 const html=fs.readFileSync(new URL('../food-planner.html',import.meta.url),'utf8');
 const advanced=html.match(/<details id="advanced" class="advanced">([\s\S]+?)<\/details>/)?.[1];
 assert.ok(advanced);
 for(const id of ['platform','season','flavor','temperature','method','priority','start','end','sort']){
  assert.ok(advanced.includes('id="'+id+'"'),id+' is retained in the optional panel');
 }
 for(const id of ['search','kind','review','schedule','view']){
  assert.ok(html.includes('id="'+id+'"')&&!advanced.includes('id="'+id+'"'),id+' remains directly accessible');
 }
});
test('clear removes hidden filters and filtering views without changing table layout or ordering',()=>{
 const html=fs.readFileSync(new URL('../food-planner.html',import.meta.url),'utf8');
 const source=html.split('<script>')[1].split('</script>')[0];
 const entries=source.match(/const filterEntries=[^\n]+/)?.[0];
 const helpers=source.slice(source.indexOf('const filterIds='),source.indexOf('function filtered(){'));
 const values=Object.fromEntries(['search','kind','platform','review','schedule','season','flavor','temperature','method','priority','start','end','sort','view','advancedSummary'].map(k=>[k,{value:''}]));
 let renders=0;
 const run=new Function('$','render',entries+';'+helpers+'return {clearFilters,updateAdvancedSummary};')(id=>values[id],()=>renders++);
 for(const view of ['video','festival','food','table','card']){
  for(const key of Object.keys(values))values[key].value='selected';
  values.view.value=view;values.sort.value='priority';
  run.updateAdvancedSummary();assert.equal(values.advancedSummary.textContent,'更多篩選與排序（已選 8 項）・自訂排序');
  run.clearFilters();
  for(const key of ['search','kind','platform','review','schedule','season','flavor','temperature','method','priority','start','end'])assert.equal(values[key].value,'',key);
  assert.equal(values.view.value,view==='table'?'table':'card');
  assert.equal(values.sort.value,'priority');
  run.updateAdvancedSummary();assert.equal(values.advancedSummary.textContent,'更多篩選與排序・自訂排序');
 }
 assert.equal(renders,5);
 assert.ok(source.includes("$('clear').addEventListener('click',clearFilters)"));
 assert.ok(source.includes("empty.append(button('清除篩選',()=>{clearFilters();$('clear').focus({preventScroll:true});}))"));
});

// Enumerated statuses are single stored values, even when a label contains a slash.
test('planner status selector keeps the actual stored status rather than duplicate pseudo-statuses',()=>{
 const source=fs.readFileSync(new URL('../food-planner.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0];
 const tokenize=source.match(/const tokenize=v=>[^\n]+/)?.[0];
 // tokenize declaration shares a line with keys; extract just the tokenizer.
 const declarations=[tokenize,source.match(/const singleValueFilters=[^\n]+/)?.[0],source.match(/function filterValues\(filter,value\)\{[^\n]+\}/)?.[0]];
 assert.ok(declarations.every(Boolean));
 const values=new Function(declarations.join('\n')+';return filterValues;')();
 assert.deepEqual(values('schedule','暫緩／封存'),['暫緩／封存']);
 assert.deepEqual(values('schedule','已發布（已核實）'),['已發布（已核實）']);
 assert.deepEqual(values('review','已審閱（僅企劃）'),['已審閱（僅企劃）']);
 assert.deepEqual(values('schedule',''),[]);
 assert.deepEqual(values('platform','Facebook、Instagram、Threads'),['Facebook','Instagram','Threads']);
 assert.deepEqual(values('method','燉／煮'),['燉','煮']);
 assert.ok(source.includes('records.flatMap(r=>filterValues(f,r[k]))'));
 assert.ok(source.includes('!filterValues(f,r[k]).includes($(f).value)'));
});

// Brand-dominant light surfaces and consistent card action anchors.
test('planner keeps equal-row card actions aligned without shrinking controls',()=>{
 const html=fs.readFileSync(new URL('../food-planner.html',import.meta.url),'utf8');
 const css=html.split('<style>')[1].split('</style>')[0];
 assert.ok(css.includes('--cream:#f7f4ed'));
 assert.ok(css.includes('--muted:#54667a;--soft:#e8edf2'));
 assert.ok(css.includes('.card{display:flex;flex-direction:column;'));
 assert.ok(css.includes('.card .actions{margin-top:auto;padding-top:8px}'));
 assert.ok(css.includes('min-height:48px'));
 assert.ok(css.includes('button.primary{background:var(--navy);color:white;'));
});
