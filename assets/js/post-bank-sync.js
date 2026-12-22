(()=>{
'use strict';
const VERSION='post-bank-sync-private-local-v1';
const PRODUCT_IMAGE_AUTHORITY='products-v3';
const SITE='https://ts15825868.github.io/xianjiawei/';
const ERP_ORIGIN='https://xianjiawei-internal.tung314069.workers.dev';
const MAX_PRIVATE_FILE_BYTES=5*1024*1024;
const ARCHIVE_VERSION='current-public-posts-authority-20260820-v8-six-public-products';
// Classify the old content for review only; source metadata and media claims are never actionable.
const CURRENT_ARCHIVE_REFERENCE_IDS=new Set(['guilu-gao','guilu-drink-30','guilu-drink-180','luerong-fen']);
const SOURCE_PREFIX='公開母庫:';
const PAGE_SIZE=60;
const WRITE_CONCURRENCY=4;
const ALLOWED_PLATFORMS=new Set(['Facebook','Instagram','LINE OA','LINE OA 廣播','LINE VOOM','Google 商家']);
function toast(message,error=false){const root=document.getElementById('toastRoot');if(!root){if(error)console.error(message);return}const node=document.createElement('div');node.className=`toast ${error?'error':''}`;node.textContent=message;root.appendChild(node);setTimeout(()=>node.remove(),6200)}
async function api(path,options={}){const response=await fetch(`/api${path}`,{credentials:'same-origin',cache:'no-store',...options,headers:{...(options.body?{'content-type':'application/json'}:{}),...(options.headers||{})}});const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{data={message:raw}}if(!response.ok)throw new Error(data.error||data.detail||data.message||`HTTP ${response.status}`);return data}
function listItems(data){return Array.isArray(data)?data:(data?.items||data?.results||data?.records||[])}
async function allExisting(){const output=[];let offset=0,total=Infinity;while(offset<total&&offset<5000){const data=await api(`/posts?limit=${PAGE_SIZE}&offset=${offset}`),items=listItems(data);output.push(...items);total=Number(data?.total??data?.count??(items.length<PAGE_SIZE?output.length:Infinity));if(!items.length||items.length<PAGE_SIZE)break;offset+=items.length}return output}
function sourceId(post){const source=String(post?.image_source||''),match=source.match(/(?:公開母庫|公開500母庫|公開發布中心):([^|]+)/);return match?match[1].trim():''}
function titleOf(post){return String(post?.title||'').trim()}
function existingIdentity(existing){const existingIds=new Set(),legacyTitles=new Set();for(const post of existing||[]){const id=sourceId(post);if(id)existingIds.add(id);else{const title=titleOf(post);if(title)legacyTitles.add(title)}}return{existingIds,legacyTitles}}
function missingPosts(active,existing){const {existingIds,legacyTitles}=existingIdentity(existing);return active.filter(post=>{const id=String(post?.id||'').trim(),title=titleOf(post);if(id&&existingIds.has(id))return false;if(title&&legacyTitles.has(title))return false;return true})}
function platforms(value){const list=Array.isArray(value)?value:[];const safe=[...new Set(list.map(v=>String(v||'').trim()).filter(v=>ALLOWED_PLATFORMS.has(v)))];return safe.length?safe:['Facebook','Instagram']}
function protectedPost(post){return post?.status==='published'||post?.status==='archived'||post?.prevent_republish===true||post?.do_not_republish===true||/published.*locked/i.test(String(post?.image_status||''))}
function campaignHold(post){return post?.campaign_hold===true||Boolean(post?.hold_until)||String(post?.status||'')==='campaign_hold'}
function needsGeneration(post){const status=String(post?.image_status||''),mode=String(post?.candidate_generation_mode||post?.regeneration_mode||'');return status==='needs_generation'||status==='replace-required'||post?.requires_image_generation===true||/chatgpt.*required|chatgpt_handoff/i.test(mode)||!String(post?.image_url||'').trim()}
function absoluteImage(value){const text=String(value||'').trim();if(!text)return'';if(/^https:\/\//i.test(text)||/^data:image\//i.test(text))return text;return `${SITE}${text.replace(/^\//,'')}`}
function marker(post,requires){const refs=(post?.product_refs||[]).map(v=>String(v||'').trim()).filter(Boolean).join(',');return `${SOURCE_PREFIX}${post.id}|${requires?'needs-generation':String(post.image_status||'candidate')}|${refs}`.slice(0,480)}
function payload(post){const requires=needsGeneration(post),image=requires?'':absoluteImage(post.image_url);return{title:String(post.title||'仙加味貼文').slice(0,180),headline:String(post.headline||'').slice(0,300),copy:String(post.copy||'').slice(0,10000),category:String(post.category||'日常節奏').slice(0,80),platforms:platforms(post.platforms),image_url:image,image_alt:String(post.image_alt||post.title||'仙加味待審核候選圖').slice(0,300),image_source:marker(post,requires),image_width:Number(post.image_width||0)||0,image_height:Number(post.image_height||0)||0,image_bytes:Number(post.image_bytes||0)||0,image_quality_status:requires?'needs-generation':'unknown'}}
function validateExport(data){
 if(!data||data.schema!=='xjw-post-bank-export-v1')throw new Error('目前貼文母庫 exporter schema 不符合正式契約');
 if(!String(data.runtime||'').trim()||!/export/i.test(String(data.runtime)))throw new Error('目前貼文母庫 exporter 缺少能力識別');
 if(data.retired_assets_removed!==true)throw new Error('目前貼文母庫尚未確認退役錯圖已移除，停止同步。');
 const authority=`${data.product_image_authority||''} ${data.product_image_version||''}`;
 if(!/products-v3/i.test(authority)||/products-v2/i.test(authority))throw new Error('目前貼文母庫沒有維持 products-v3 正式產品圖權威');
 const caps=data.capabilities||{};
 for(const key of ['current_post_count','post_count_matches_current_catalog','unique_post_ids','products_v3_authority','products_v2_forbidden','regeneration_clears_old_image'])if(caps[key]!==true)throw new Error(`目前貼文母庫 exporter 缺少安全能力：${key}`);
 const posts=Array.isArray(data.posts)?data.posts:[];
 if(posts.length<1)throw new Error('目前貼文母庫沒有可同步內容');
 if(Number(data.post_count||posts.length)!==posts.length)throw new Error(`目前母庫宣告數量與實際不一致：${data.post_count}/${posts.length}`);
 const ids=posts.map(post=>String(post?.id||'').trim());
 if(ids.some(id=>!id)||new Set(ids).size!==posts.length)throw new Error('目前貼文母庫存在空白或重複ID，已停止同步避免資料互相覆蓋。');
 for(const post of posts){const image=String(post?.image_url||'').trim();if(/\/images\/products-v2\//i.test(image))throw new Error(`${post.id} 仍帶 products-v2 舊產品圖`);if(needsGeneration(post)&&image)throw new Error(`${post.id} 需重生成但仍帶舊錯圖`)}
 return data;
}
function archivePreview(data){
 const baseline=data?.publishing_defaults;
 const counts=data?.counts,posts=data?.posts;
 if(data?.version!==ARCHIVE_VERSION||data.authority!=='TS15825868/xianjiawei'||
    data.privacy!=='public-safe-marketing-content-only'||data.updatedAt!=='2026-08-20'||
    data.productAuthority?.textAuthority!=='public-product-master.json'||
    !baseline||!['publish_allowed','schedule_enabled','auto_approve','auto_schedule','auto_publish'].every(key=>baseline[key]===false)||
    !Array.isArray(posts)||posts.length===0||counts?.total!==posts.length)throw new Error('私人歷史備份的來源或筆數格式不符合。');
 const ids=new Set(),summary={kind:'archive-preview',total:posts.length,pending:0,published:0,held:0,retiredOrUnrecognized:0,actionable:0};
 for(const post of posts){
  if(!post||typeof post.id!=='string'||!post.id.trim()||ids.has(post.id.trim())||
     typeof post.title!=='string'||typeof post.copy!=='string'||post.publish_allowed!==false||
     !(post.status==='pending_review'||post.status==='published')||
     ['auto_approve','auto_schedule','auto_publish','schedule_enabled'].some(key=>post[key]===true)||
     ((post.scheduled_at!==null&&post.scheduled_at!==undefined)&&post.status!=='published'))
   throw new Error('私人歷史備份有重複 ID 或不安全的紀錄格式。');
  ids.add(post.id.trim());
  if(post.status==='published'){
   if(!protectedPost(post)||post.prevent_republish!==true||post.do_not_republish!==true)
    throw new Error('私人歷史備份的已發紀錄缺少禁止重發標記。');
   summary.published+=1;
  }else summary.pending+=1;
  if(campaignHold(post))summary.held+=1;
  const refs=post.product_refs;
  if(refs!==undefined&&(!Array.isArray(refs)||refs.some(x=>typeof x!=='string')))
   throw new Error('私人歷史備份的商品引用格式不符合。');
  if(refs?.some(x=>!CURRENT_ARCHIVE_REFERENCE_IDS.has(x)))summary.retiredOrUnrecognized+=1;
 }
 if(counts.pending_review!==summary.pending||counts.published_locked!==summary.published)throw new Error('私人歷史備份的狀態數量不吻合。');
 return Object.freeze(summary);
}
async function loadBank(file){
 if(!file||typeof file.text!=='function')throw new Error('請先選擇私人母庫匯出 JSON 檔。');
 if(!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_PRIVATE_FILE_BYTES)throw new Error('私人母庫檔案為空白或超過 5 MB。');
 let data;
 try{data=JSON.parse(await file.text());}catch{throw new Error('無法讀取私人母庫 JSON 檔。');}
 if(data?.version===ARCHIVE_VERSION)return archivePreview(data);
 return validateExport(data);
}
async function runPool(items,worker,onProgress){let index=0,done=0;const errors=[];async function runner(){while(true){const current=index++;if(current>=items.length)return;try{await worker(items[current],current)}catch(error){errors.push({item:items[current],error})}done++;onProgress?.(done,items.length)}}await Promise.all(Array.from({length:Math.min(WRITE_CONCURRENCY,items.length||1)},runner));return errors}
async function sync(button,file,{apply=false}={}){
 if(window.location.origin!==ERP_ORIGIN||button.dataset.busy==='1')return;
 button.dataset.busy='1';button.disabled=true;const original=button.textContent;button.textContent='核對私人母庫…';
 try{
  const actor=await api('/me');
  if(actor?.role!=='owner'||Number(actor.active)!==1)throw new Error('僅啟用中的系統擁有者可匯入私人母庫。');
  const bank=await loadBank(file);
  if(bank.kind==='archive-preview'){
   toast('歷史備份預覽：'+bank.total+' 筆，其中待審 '+bank.pending+' 筆、已發 '+bank.published+' 筆、暫停 '+bank.held+' 筆、含非現售或未知商品引用 '+bank.retiredOrUnrecognized+' 筆（可能重疊）。備份僅供核對，未同步、不排程、不發布。');
   return;
  }
  if(apply!==true){
   toast('私人匯出檔已驗證：'+bank.posts.length+' 筆。這次只預覽，沒有寫入。');
   return;
  }
  if(!window.confirm('匯入私人母庫檔的 '+bank.posts.length+' 筆紀錄？已發布、活動暫停及重複紀錄不會匯入；其餘資料只建草稿或送待審，不核准、不排程、不發布。'))return;
  const existing=await allExisting();
  const protectedCount=bank.posts.filter(protectedPost).length,holdCount=bank.posts.filter(p=>!protectedPost(p)&&campaignHold(p)).length,active=bank.posts.filter(p=>!protectedPost(p)&&!campaignHold(p)),missing=missingPosts(active,existing);
  if(!missing.length){toast(`目前母庫 ${bank.posts.length} 篇已同步：現有${existing.length}篇；已發布鎖定${protectedCount}篇、活動冷卻${holdCount}篇均維持保護。`);return}
  let created=0,pending=0,generation=0;
  const errors=await runPool(missing,async post=>{const requires=needsGeneration(post),createdPost=await api('/posts',{method:'POST',body:JSON.stringify(payload(post))});created++;if(requires){generation++;return}await api(`/posts/${encodeURIComponent(createdPost.id)}/regeneration-ready`,{method:'POST',body:JSON.stringify({mode:'all'})});pending++},(done,total)=>{button.textContent=`同步中 ${done}/${total}`});
  const failed=errors.length;toast(`目前母庫 ${bank.posts.length} 篇同步：新增${created}篇（待審核${pending}、需重生成草稿${generation}），略過已存在${active.length-missing.length}篇、已發布鎖定${protectedCount}篇、活動冷卻${holdCount}篇${failed?`；失敗${failed}篇`:''}。`,failed>0);
  document.dispatchEvent(new CustomEvent('xjw-post-bank-synced',{detail:{bankCount:bank.posts.length,created,pending,generation,failed,protectedCount,holdCount,exportRuntime:bank.runtime,retiredAssetsRemoved:true,productImageAuthority:PRODUCT_IMAGE_AUTHORITY}}));document.querySelector('[data-refresh]')?.click();
 }catch(error){toast(error?.message||String(error),true)}finally{button.dataset.busy='0';button.disabled=false;button.textContent=original}
}
function install(){
 if(window.location.origin!==ERP_ORIGIN)return;
 const actions=document.querySelector('.publish-header-actions');if(!actions||actions.querySelector('[data-sync-post-bank]'))return;
 const control=document.createElement('label');control.textContent='私人母庫 JSON ';
 const file=document.createElement('input');file.type='file';file.accept='.json,application/json';control.appendChild(file);
 const button=document.createElement('button');button.type='button';button.className='btn';button.dataset.syncPostBank='1';button.textContent='預覽私人母庫';
 button.addEventListener('click',()=>sync(button,file.files?.[0]));const add=actions.querySelector('[data-add-post]');
 actions.insertBefore(control,add||null);actions.insertBefore(button,add||null);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
window.XJWPostBankSync=Object.freeze({version:VERSION,productImageAuthority:PRODUCT_IMAGE_AUTHORITY,loadBank,sync,archivePreview,validateExport,allExisting,sourceId,existingIdentity,missingPosts,needsGeneration,protectedPost,campaignHold,payload});
})();
