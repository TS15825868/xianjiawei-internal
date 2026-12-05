import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MAX_ACTIONABLE_TOPICS=10;
export const ALLOWED_PLATFORMS=new Set(['Facebook','Instagram','Threads','LINE OA','LINE OA 廣播','LINE VOOM','Google 商家']);
export const safeTopicId=value=>String(value||'').trim().toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'');
export const draftCopy=value=>String(value??'').replaceAll('\\n','\n');
export function seedProjection(topic){
  const platforms=[...new Set([...(Array.isArray(topic.platforms)?topic.platforms:[]),'Threads'])].filter(name=>ALLOWED_PLATFORMS.has(String(name||'').trim()));
  if(!platforms.includes('Facebook'))platforms.unshift('Facebook');
  if(!platforms.includes('Instagram'))platforms.splice(1,0,'Instagram');
  return {
    title:String(topic.title??''), headline:String(topic.headline??''), copy:draftCopy(topic.copy),
    category:String(topic.category||'生活聊天'), platforms,
    imageAlt:String(topic.imageAlt||topic.title||''),
    proposedScheduledAt:String(topic.proposedScheduledAt||'').trim()
  };
}
export function planConversationSeeds(before,after,{onlyIds}={}){
  const rows=bank=>{
    if(!Array.isArray(bank?.topics)||!bank.topics.length)throw new Error('題庫缺少可比較的題目，停止正式同步。');
    const byId=new Map();
    for(const t of bank.topics){
      const slug=safeTopicId(t?.id);
      if(!slug||byId.has(slug)||t.seedToReview!==false)throw new Error('題庫 ID 或草稿政策不合法，停止正式同步。');
      byId.set(slug,JSON.stringify(seedProjection(t)));
    }
    return byId;
  };
  const prior=rows(before),current=rows(after);
  let changedIds=[...current].filter(([id,value])=>!prior.has(id)||prior.get(id)!==value).map(([id])=>'XJW-CONV-'+id);
  if(onlyIds!==undefined){
    if(!Array.isArray(onlyIds)||!onlyIds.length||new Set(onlyIds).size!==onlyIds.length||onlyIds.some(id=>!changedIds.includes(id)))throw new Error('指定的重試批次必須全部屬於已核對的實際差異。');
    changedIds=onlyIds;
  }
  const removedIds=[...prior.keys()].filter(id=>!current.has(id));
  if(changedIds.length>MAX_ACTIONABLE_TOPICS)throw new Error('單次草稿同步超過 10 項，請分批建立已核對的版本差異。沒有執行正式資料庫操作。');
  return {changedIds,removedIds:removedIds.map(id=>'XJW-CONV-'+id)};
}

const PROTECTED_POSTS_SQL="existing.status IN ('published','scheduled','approved','manual_required')";
export const SEED_DEDUPE_INDEXES=Object.freeze({
  title:'idx_xjw_seed_protected_trim_title',
  copy:'idx_xjw_seed_protected_trim_copy'
});
export function protectedDuplicateCheck(idSql,titleSql,copySql,rawCopySql=copySql){
  const one=(key,condition)=>`SELECT 1 FROM social_posts AS existing INDEXED BY ${SEED_DEDUPE_INDEXES[key]}
      WHERE ${PROTECTED_POSTS_SQL}
        AND ${condition}
        AND existing.id<>${idSql}`;
  return `NOT EXISTS(${one('title',`trim(existing.title)=trim(${titleSql})`)})\n    AND NOT EXISTS(${one('copy',`trim(existing.copy) IN (trim(${copySql}),trim(${rawCopySql}))`)})`;
}
export function dedupePlanStatement(){
  return `EXPLAIN QUERY PLAN SELECT 1 WHERE ${protectedDuplicateCheck("'XJW-CONV-plan-probe'","'XJW-SEED-PLAN-TITLE'","'XJW-SEED-PLAN-COPY'","'XJW-SEED-PLAN-LITERAL-COPY'")};`;
}
export function verifyDedupePlan(raw){
  const rows=(Array.isArray(raw)?raw[0]?.results:raw?.results);
  if(!Array.isArray(rows))throw new Error('無法確認草稿保護索引；不執行寫入。');
  const details=rows.map(r=>String(r?.detail??''));
  const equalitySearch=/^SEARCH (?:existing|social_posts) USING (?:COVERING )?INDEX (\S+) \(<expr>=\?\)$/i;
  const confirmed=details.map(detail=>detail.match(equalitySearch)?.[1]).filter(Boolean);
  if(details.some(value=>/\bSCAN\s+(?:existing|social_posts)\b/i.test(value))||
    !Object.values(SEED_DEDUPE_INDEXES).every(index=>confirmed.includes(index)))
    throw new Error('未證實使用兩個精確去重索引；不執行寫入。');
  return {boundedDuplicateLookups:2};
}

export function verifyStatement(ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>MAX_ACTIONABLE_TOPICS||new Set(ids).size!==ids.length||
      !ids.every(id=>typeof id==='string'&&/^XJW-CONV-[a-z0-9-]+$/.test(id)))throw new Error('驗收只能查詢已計畫的精確草稿 ID。');
  return `SELECT id,status,platforms_json,CASE WHEN status='draft' AND instr(copy,char(92)||'n')>0 THEN 1 ELSE 0 END AS has_literal_newline FROM social_posts WHERE id IN (${ids.map(id=>"'"+id+"'").join(',')});`;
}
export function verifyResults(raw,ids){
  verifyStatement(ids);
  const rows=(Array.isArray(raw)?raw[0]?.results:raw?.results);
  if(!Array.isArray(rows)||rows.length!==ids.length||new Set(rows.map(x=>x?.id)).size!==ids.length)throw new Error('此次目標資料未全數對應，停止重試；請核對受保護重複內容及原有狀態。');
  for(const id of ids){
    const r=rows.find(row=>row?.id===id);
    if(!r||typeof r.status!=='string'||!r.status)throw new Error('此次目標有未知狀態，不能認列同步成功。');
    if(r.status!=='draft')continue; // Existing non-drafts remain untouched and are not counted as new drafts.
    let platforms;
    try{platforms=JSON.parse(r.platforms_json);}catch{}
    if(!Array.isArray(platforms)||!['Facebook','Instagram','Threads'].every(name=>platforms.includes(name))||r.has_literal_newline!==0)throw new Error('此次目標草稿的平台或換行驗證未通過。');
  }
  return {matched:rows.length,verifiedDrafts:rows.filter(x=>x.status==='draft').length,retainedNonDrafts:rows.filter(x=>x.status!=='draft').length};
}
export async function assertDailyD1Budget({account,token,fetcher=fetch,now=new Date()}={}){
  if(!/^[a-f0-9]{32}$/.test(String(account??''))||!token)throw new Error('缺少 Cloudflare 帳戶分析權限或憑證；未連線正式 D1。');
  const day=now.toISOString().slice(0,10);
  const query='query D1DraftDailyUsage($account: String!, $day: Date!) { viewer { accounts(filter: {accountTag: $account}) { d1AnalyticsAdaptiveGroups(limit: 2, filter: {date_geq: $day, date_leq: $day}) { sum { rowsRead rowsWritten } } } } }';
  const response=await fetcher('https://api.cloudflare.com/client/v4/graphql',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify({query,variables:{account,day}})
  });
  if(!response.ok)throw new Error('Cloudflare 帳戶用量無法驗證；未執行 D1 SQL。');
  const body=await response.json(),accounts=body?.data?.viewer?.accounts,groups=accounts?.[0]?.d1AnalyticsAdaptiveGroups;
  if(body?.errors?.length||accounts?.length!==1||groups?.length!==1)throw new Error('帳戶當日用量資料缺漏或不明；未執行 D1 SQL。');
  const usage=groups[0]?.sum;
  // Stay below the 1M-row reserve with additional lag/operation margin.
  if(!Number.isSafeInteger(usage?.rowsRead)||usage.rowsRead<0||usage.rowsRead>3_950_000||
     !Number.isSafeInteger(usage?.rowsWritten)||usage.rowsWritten<0||usage.rowsWritten>95_000)
    throw new Error('D1 免費額度無法確認保留安全餘量；未執行 SQL。');
  return {day,rowsRead:usage.rowsRead,rowsWritten:usage.rowsWritten};
}
if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [command,planPath,resultPath]=process.argv.slice(2);
  if(command==='budget'){
    console.log(JSON.stringify(await assertDailyD1Budget({account:process.env.CLOUDFLARE_ACCOUNT_ID,token:process.env.CLOUDFLARE_API_TOKEN})));
  }else if(command==='print-dedupe-plan'){
    console.log(dedupePlanStatement());
  }else if(command==='check-dedupe-plan'){
    console.log(JSON.stringify(verifyDedupePlan(JSON.parse(fs.readFileSync(planPath,'utf8')))));
  }else{
    const plan=JSON.parse(fs.readFileSync(planPath,'utf8'));
    if(command==='print-verify')console.log(verifyStatement(plan.changedIds));
    else if(command==='check-verify')console.log(JSON.stringify(verifyResults(JSON.parse(fs.readFileSync(resultPath,'utf8')),plan.changedIds)));
    else throw new Error('未知的題庫同步操作。');
  }
}
