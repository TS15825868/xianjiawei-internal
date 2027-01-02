const state={me:null,items:[],total:0,counts:{},filter:'',status:'all',missingMedia:false,listLoaded:false,loading:false,loadingAll:false,queuedLoad:null,platforms:null,loadId:0,maintenanceReadonly:false};
const PAGE_SIZE=(window.matchMedia&&window.matchMedia('(max-width:720px)').matches)?6:18;
const CUSTOMER_INTERNAL_TERMS=['待審核','人工審核','16項','核准','不自動排程','不自動發布','貼文中心','發布中心','ERP','products-v3','守門員','母庫','資料庫','D1','Worker','GitHub','Workflow','候選圖','回填','重新生成','ChatGPT','不重畫','圖片呈現時','看圖片時','產品圖片','版面效果','產品本體','誤畫','正式原圖','正式產品原圖','正式比例','正式包裝','目前正式','最新確認','此類貼文需確認','舊的300g','舊版','debug','TODO','placeholder','假資料','Cloudflare','API Token','Secret','Repository','Repo','commit','deploy','部署','快取版本','測試資料','內部檢查','客戶實際會看到的文案','產品原圖','正式資訊','正式說明'];
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=(v='')=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=(v='')=>String(v).toLowerCase().replace(/\s+/g,'');
const fmt=v=>v?new Date(v).toLocaleString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'}):'—';

function postMediaPreview(post){
  if(Array.isArray(post.media_set)&&post.media_set.length>1)return `<div class="xjw-media-set-preview">${post.media_set.map((item,i)=>`<figure><img class="xjw-image-preview" src="${esc(item.url)}" alt="${esc(item.alt)}" loading="lazy" decoding="async"><figcaption>${i+1} / ${post.media_set.length}｜${esc(item.alt)}</figcaption></figure>`).join('')}</div>`;
  const media=post.video_url||post.media_url||post.image_url;
  const video=post.video_url||['video','reel','reels','short_video'].includes(String(post.media_type||'').toLowerCase())||/\.mp4(?:$|[?#])/i.test(String(media||''));
  if(video){
    if(!/^https:\/\//i.test(String(media||'')))return '<p>影片網址須使用 HTTPS。</p>';
    const poster=post.image_url&&post.image_url!==media&&/^https:\/\//i.test(post.image_url)?` poster="${esc(post.image_url)}"`:'';
    return `<video class="xjw-image-preview" controls playsinline preload="none" src="${esc(media)}"${poster} aria-label="${esc(post.title||'貼文影片')}"></video>`;
  }
  return post.image_url?`<img class="xjw-image-preview" src="${esc(post.image_url)}" alt="${esc(post.image_alt||post.title||'貼文圖片')}" loading="lazy" decoding="async" fetchpriority="low">`:'';
}

function localInput(value){
  if(!value)return'';
  const d=new Date(value);
  const parts=new Intl.DateTimeFormat('en-CA',{
    timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(d);
  const m=Object.fromEntries(parts.filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
  return`${m.year}-${m.month}-${m.day}T${m.hour}:${m.minute}`;
}

function taipeiLocalToIso(v){
  return v?new Date(`${v}:00+08:00`).toISOString():'';
}

function nextSlot(which='next'){
  const now=new Date();
  const out=[];
  for(let add=0;add<15;add++){
    const local=new Date(now.toLocaleString('en-US',{timeZone:'Asia/Taipei'}));
    local.setDate(local.getDate()+add);
    if(![2,5].includes(local.getDay()))continue;
    local.setHours(10,0,0,0);
    const iso=taipeiLocalToIso(`${local.getFullYear()}-${String(local.getMonth()+1).padStart(2,'0')}-${String(local.getDate()).padStart(2,'0')}T${String(local.getHours()).padStart(2,'0')}:${String(local.getMinutes()).padStart(2,'0')}`);
    if(new Date(iso)>now)out.push(iso);
  }
  return out[which==='following'?1:0]||new Date(Date.now()+86400000).toISOString();
}

async function api(path,options={}){
  const ctl=new AbortController();
  const timer=setTimeout(()=>ctl.abort(),Number(options.timeout||18000));
  try{
    const res=await fetch(`/api${path}`,{
      credentials:'same-origin',cache:'no-store',...options,signal:options.signal||ctl.signal,
      headers:{...(options.body instanceof FormData?{}:{'content-type':'application/json'}),...(options.headers||{})}
    });
    const raw=await res.text();
    if((res.headers.get('content-type')||'').includes('text/html')||/^\s*<!doctype html/i.test(raw)){
      throw new Error(res.status>=500?'系統暫時無法讀取資料（HTTP '+res.status+'），未開啟編輯；請稍後再試。':'登入狀態已失效，請重新整理並完成 Cloudflare Access 登入。');
    }
    let data=raw;
    try{data=raw?JSON.parse(raw):null}catch{}
    if(!res.ok)throw new Error(data?.error||data?.detail||`系統連線失敗（HTTP ${res.status}）`);
    return data;
  }catch(error){
    if(error?.name==='AbortError')throw new Error('系統回應逾時，請重新整理再試一次。');
    throw error;
  }finally{
    clearTimeout(timer);
  }
}

function toast(message,error=false){
  const root=$('#toastRoot');
  if(!root)return;
  const n=document.createElement('div');
  n.className=`toast ${error?'error':''}`;
  n.textContent=message;
  root.appendChild(n);
  setTimeout(()=>n.remove(),3800);
}

function connection(message,error=false){
  const n=$('#connectionState');
  if(n){
    n.textContent=message;
    n.classList.toggle('error',error);
  }
}

function statusLabel(v=''){
  return({draft:'草稿',pending_review:'AI品質流程',approved:'已核准',scheduled:'已排程',published:'已發布',manual_required:'需人工核對',failed:'失敗',archived:'已封存'})[v]||v||'—';
}

function setButtonBusy(button,text='處理中…'){
  if(!button)return()=>{};
  const old=button.textContent;
  button.dataset.xjwActionBusy='1';
  button.disabled=true;
  button.textContent=text;
  return()=>{
    delete button.dataset.xjwActionBusy;
    button.disabled=Boolean(button.dataset.contentAuditDisabled||button.dataset.xjwSafetyDisabled||button.dataset.xjwPlatformDisabled||button.dataset.xjwOfflineDisabled);
    button.textContent=old;
  };
}

function applyMaintenanceMode(){
  const readonly=Boolean(state.maintenanceReadonly);
  document.documentElement.dataset.maintenanceReadonly=readonly?'true':'false';
  const add=$('[data-add-post]');
  if(add){
    add.disabled=readonly;
    add.setAttribute('aria-disabled',readonly?'true':'false');
    add.title=readonly?'系統整理期間暫停新增；驗證恢復後會重新開放。':'';
  }
  if(readonly){
    const user=$('#userState');
    if(user)user.textContent='系統整理模式（唯讀）';
  }
}

function audit(post){
  const copy=norm([post.title,post.headline,post.copy,post.category].join(' '));
  const image=norm([post.image_url,post.image_alt,post.image_source].join(' '));
  const rules=[
    ['龜鹿膏',['龜鹿膏','gao']],
    ['龜鹿飲30',['30cc','龜鹿飲30','drink-30']],
    ['龜鹿飲180',['180cc','龜鹿飲180','drink-180']],
    ['龜鹿湯塊',['湯塊','soup']],
    ['鹿茸粉',['鹿茸粉','antler']],
    ['龜鹿膠',['龜鹿膠','jiao']]
  ];
  const mentioned=rules.filter(([,keys])=>keys.some(k=>copy.includes(norm(k))));
  const productMatched=mentioned.some(([,keys])=>keys.some(k=>image.includes(norm(k))));
  const multiProductImage=mentioned.length>=2&&['六項','全系列','產品總覽','products-all','all-products','全品項','產品合照','產品情境圖'].some(k=>image.includes(norm(k)));
  const internalHit=CUSTOMER_INTERNAL_TERMS.find(term=>[post.title,post.headline,post.copy,post.image_alt].filter(Boolean).join(' ').toLowerCase().includes(term.toLowerCase()));
  if(internalHit)return{level:'danger',text:`顧客文案含內部作業用語「${internalHit}」，請先改成客戶可直接閱讀的文字。`};
  if(!post.image_url)return{level:'danger',text:'缺少圖片，不能通過審核。'};
  if(mentioned.length&&!productMatched&&!multiProductImage){
    return{level:'danger',text:`文案提到「${mentioned.map(x=>x[0]).join('、')}」，圖片資訊無法確認對應產品，請先修正。`};
  }
  if(!post.image_alt)return{level:'warning',text:'尚未填寫圖片說明，請補齊後再完成審核。'};
  if(['needs_rework','needs_regeneration','rejected','low','missing'].includes(String(post.image_quality_status||'').trim().toLowerCase()))
    return{level:'danger',text:'目前圖片仍標記為需要重製／品質不合格。請更換正確情境圖片，交由AI修復並重新驗證16項品質證據。'};
  return{level:'ok',text:'基本圖文預檢通過；AI品質流程與正式發布授權分開。'};
}

function metricsData(){
  const c=state.counts||{};
  return{
    draft:Number(c.draft||0),
    pending:Number(c.pending_review||0),
    approved:Number(c.human_approved??c.approved??0),
    aiPending:Number(c.ai_pending||0),
    aiApproved:Number(c.ai_approved||0),
    scheduled:Number(c.scheduled||0),
    published:Number(c.published||0),
    manual:Number(c.manual_required||0)
  };
}

function renderMetrics(){
  const root=$('#metrics');
  if(!root)return;
  const c=metricsData();
  root.innerHTML=[
    ['草稿',c.draft,'draft'],
    ['AI品質流程',c.pending,'pending_review'],
    ['AI預審／發布未授權',c.aiPending,'ai_pending'],
    ['AI 已核准',c.aiApproved,'ai_approved'],
    ['人工已核准',c.approved,'human_approved'],
    ['已排程',c.scheduled,'scheduled'],
    ['已發布',c.published,'published'],
    ['需人工核對',c.manual,'manual_required']
  ].map(([label,value,status])=>`<button class="publish-metric ${state.status===status?'active':''}" data-filter-status="${status}"><small>${label}</small><strong>${value}</strong></button>`).join('');
}

function renderPlatforms(){
  const root=$('#platformSummary');
  if(!root||root.dataset.livePlatformSummary==='1')return;
  const entries=Object.entries(state.platforms?.platforms||{});
  root.innerHTML=entries.length
    ?entries.map(([name,p])=>{
      if(name==='Threads')return '<span class="platform-chip manual" data-threads-route="metricool">Threads：Metricool 待遠端發布驗證</span>';
      return `<span class="platform-chip ${p.ready?'ready':'manual'}">${esc(name)}：${p.ready?'已設定，待連線驗證':'人工／未授權'}</span>`;
    }).join('')
    :'<span class="platform-chip">平台狀態稍後載入</span>';
}

function card(post){
  const a=audit(post);
  const aiNeedsHuman=post.status==='approved'&&!String(post.approved_by||'').trim();
  const partialHold=post.partial_public_receipt_hold?.partial===true?post.partial_public_receipt_hold:null;
  const locked=post.status==='published'||Boolean(partialHold);
  const readOnly=state.maintenanceReadonly||Boolean(partialHold);
  // These actions are not available until the independent, version-bound content audit returns.
  const auditGate='disabled data-content-audit-disabled="1" title="圖文檢查中，請稍候"';
  const locallyGated=auditGate+(a.level==='danger'?' data-content-audit-local-disabled="1"':'');
  return`<article class="card xjw-row publish-card" data-status="${esc(post.status)}" data-audit-updated-at="${esc(post.updated_at||'')}" data-content-audit="pending" data-locked="${locked?'true':'false'}"${partialHold?' data-external-published-hold="1" data-partial-public-receipt-hold="1"':''}>
    <div class="xjw-row-head">
      <div><p class="eyebrow">${esc(post.category||'貼文')}</p><h3>${esc(post.title||'未命名貼文')}</h3></div>
      <span class="status-pill ${esc(aiNeedsHuman?'pending_review':post.status)}">${esc(aiNeedsHuman?'AI預審完成・發布未授權':statusLabel(post.status))}</span>
    </div>
    <div class="xjw-meta"><span>${esc((post.platforms||[]).join('／')||'未指定平台')}</span>${post.scheduled_at?`<span>排程：${esc(fmt(post.scheduled_at))}</span>`:(post.proposed_scheduled_at?`<span>候選時段（尚未排程）：${esc(fmt(post.proposed_scheduled_at))}</span>`:'')}</div>
    ${post.headline?`<h4>${esc(post.headline)}</h4>`:''}
    <div class="public-copy-label">客戶實際會看到的文案</div><div class="xjw-copy">${esc(post.copy||'尚無文案')}</div>
    ${postMediaPreview(post)}
    <div class="xjw-${a.level}"><strong>內部檢查（不會發布）</strong><br>${esc(a.text)}</div>
    ${partialHold?`<div class="xjw-warning" role="status"><strong>外部發布回執核對中｜僅供查看</strong><br>${esc(partialHold.reason)}</div>`:''}
    ${aiNeedsHuman?'<div class="xjw-warning"><strong>AI 已完成品質初審，但不是人工核准。</strong><br>原文案、圖片及預審證據已保留；品質由AI維護，對外發布仍須另行授權。</div>':''}
    <div class="xjw-actions">
      <button class="btn small" data-post-view="${esc(post.id)}">查看／發布結果</button>
      ${!readOnly&&!locked?`<button class="btn small orange" data-post-edit="${esc(post.id)}">重新編輯</button>`:''}
      ${!readOnly&&post.status==='draft'?`<button class="btn small green" data-post-status="pending_review" data-id="${esc(post.id)}" ${locallyGated}>交給AI審核</button>`:''}
      ${!readOnly&&post.status==='pending_review'?`<button class="btn small green" data-post-status="approved" data-id="${esc(post.id)}" ${locallyGated}>另行發布核准</button><button class="btn small green" data-post-approve-now="${esc(post.id)}" data-approval-mode="schedule" ${auditGate}>核准並排程</button><button class="btn small green" data-post-approve-now="${esc(post.id)}" ${auditGate}>立即發布</button><button class="btn small" data-post-status="draft" data-id="${esc(post.id)}">退回草稿</button>`:''}
      ${!readOnly&&aiNeedsHuman?`<button class="btn small orange" data-post-prepare-human-review="${esc(post.id)}">返回AI品質流程</button>`:''}
      ${!readOnly&&post.status==='approved'&&!aiNeedsHuman?`<button class="btn small orange" data-post-schedule="${esc(post.id)}" ${auditGate}>安排時間</button><button class="btn small green" data-post-publish-now="${esc(post.id)}" ${auditGate}>立即發布</button>`:''}
      ${!readOnly&&post.status==='scheduled'?`<button class="btn small orange" data-post-schedule="${esc(post.id)}" ${auditGate}>修改時間</button><button class="btn small" data-post-status="draft" data-id="${esc(post.id)}">取消排程</button><button class="btn small green" data-post-publish-now="${esc(post.id)}" ${auditGate}>立即發布</button>`:''}
      ${post.status==='manual_required'?`<button class="btn small" data-post-deliveries="${esc(post.id)}">查看各平台狀態</button>`:''}
    </div>
  </article>`;
}

function markBrokenImages(root){
  if(!root)return;
  root.querySelectorAll('article.publish-card img.xjw-image-preview').forEach(img=>{
    if(img.dataset.loadGuard==='1')return;
    img.dataset.loadGuard='1';
    const fail=()=>{
      const card=img.closest('article.publish-card');
      if(!card)return;
      card.dataset.imageBroken='true';
      img.hidden=true;
      let note=card.querySelector('[data-broken-image-warning]');
      if(!note){
        note=document.createElement('div');
        note.dataset.brokenImageWarning='1';
        note.className='xjw-danger';
        note.innerHTML='<strong>圖片載入失敗，禁止審核通過／發布。</strong><br>請先重新上傳正式圖片或修正圖片網址，再進行人工視覺審核。';
        const actions=card.querySelector('.xjw-actions');
        card.insertBefore(note,actions||null);
      }
      card.querySelectorAll('[data-post-status="approved"],[data-post-publish-now],[data-post-approve-now],[data-post-schedule]').forEach(button=>{button.dataset.contentAuditDisabled='1';button.disabled=true;});
    };
    img.addEventListener('error',fail,{once:true});
    img.addEventListener('load',()=>{if(img.naturalWidth<2)fail();},{once:true});
    if(img.complete&&img.naturalWidth<2)fail();
  });
}

function hasAttachedMedia(post){
  const present=value=>typeof value==='string'&&value.trim().length>0;
  return [post.image_url,post.video_url,post.media_url].some(present)||
    (Array.isArray(post.media_set)&&post.media_set.some(item=>present(item?.url)));
}

function renderQuickFilters(){
  const group=$('#postQuickFilters');
  if(!group)return;
  $$('[data-filter-status]',group).forEach(button=>button.setAttribute('aria-pressed',String(state.status===button.dataset.filterStatus)));
  const missing=$('[data-filter-missing-media]',group);
  if(missing){
    missing.disabled=!state.listLoaded;
    missing.setAttribute('aria-pressed',String(state.missingMedia));
  }
  const note=$('#postFilterResult');
  if(note){
    const message=state.missingMedia&&state.listLoaded
      ?`已載入 ${state.items.length}／${state.total} 篇，其中 ${state.items.filter(post=>!hasAttachedMedia(post)).length} 篇尚未附圖片或影片；未載入的貼文不包含在內。`
      :'缺素材只檢查已載入貼文，不查整個資料庫。';
    if(note.textContent!==message)note.textContent=message;
  }
}

function renderList(){
  const root=$('#listRoot');
  if(!root||!state.listLoaded)return;
  renderQuickFilters();
  const visible=state.missingMedia?state.items.filter(post=>!hasAttachedMedia(post)):state.items;
  const signature=JSON.stringify([state.status,state.filter,state.missingMedia,state.total,state.loadingAll,state.items.map(p=>[p.id,p.updated_at,p.status,p.image_url,hasAttachedMedia(p),p.partial_public_receipt_hold?.reason||''])]);
  if(root.dataset.renderSignature===signature){renderMetrics();return;}
  root.dataset.renderSignature=signature;
  const remaining=Math.max(0,state.total-state.items.length);
  const list=visible.length
    ?`<div class="xjw-list">${visible.map(card).join('')}</div>`
    :state.missingMedia
      ?'<section class="card empty-state"><h3>已載入的貼文沒有缺素材</h3><p>如有剩餘貼文可載入下一批，或關閉缺素材篩選。</p></section>'
      :'<section class="card empty-state"><h3>沒有符合條件的貼文</h3><p>可調整搜尋／狀態條件，或新增貼文草稿。</p></section>';
  root.innerHTML=list+(remaining>0?`<div class="publish-load-more"><button class="btn primary" data-load-more ${state.loadingAll?'disabled':''}>載入下一批 ${Math.min(PAGE_SIZE,remaining)} 篇</button><button class="btn" data-load-all ${state.loadingAll?'disabled':''}>${state.loadingAll?'正在載入全部貼文…':`載入全部剩餘 ${remaining} 篇`}</button></div>`:'');
  renderMetrics();
  markBrokenImages(root);
  requestAnimationFrame(()=>document.dispatchEvent(new CustomEvent('xjw-publishing-list-rendered')));
}

function queryPath(offset=0,limit=PAGE_SIZE){
  const p=new URLSearchParams({limit:String(Math.min(60,Math.max(1,Number(limit)||PAGE_SIZE))),offset:String(offset)});
  if(state.status!=='all')p.set('status',state.status);
  if(state.filter.trim())p.set('q',state.filter.trim());
  return`/posts?${p}`;
}

async function loadPlatforms(loadId){
  try{
    const data=await api('/platform-authorization',{timeout:12000});
    if(loadId!==state.loadId)return;
    state.platforms=data;
    renderPlatforms();
  }catch{
    if(loadId===state.loadId){
      state.platforms=null;
      renderPlatforms();
    }
  }
}

async function load({append=false,batchSize=PAGE_SIZE}={}){
  if(state.loading){
    // Preserve the latest search/filter/refresh request while D1 is loading.
    // Repeated pagination clicks must not enqueue extra pages.
    if(!append)state.queuedLoad={append:false};
    return false;
  }
  const loadId=++state.loadId;
  state.loading=true;
  const offset=append?state.items.length:0;
  connection(append?'載入更多貼文中…':'讀取貼文中…');
  const refreshButtons=$$('[data-refresh]');
  if(!append)refreshButtons.forEach(b=>b.disabled=true);
  const loadMore=$('[data-load-more]');
  const doneMore=setButtonBusy(loadMore,'載入中…');
  try{
    const data=await api(queryPath(offset,batchSize),{timeout:10000});
    if(loadId!==state.loadId)return false;
    if(data?.maintenance_readonly||data?.maintenance_no_login){state.maintenanceReadonly=true;applyMaintenanceMode();}
    const batch=Array.isArray(data)?data:(data?.items||[]);
    state.items=append?[...state.items,...batch.filter(n=>!state.items.some(o=>o.id===n.id))]:batch;
    state.total=Number(data?.total??state.items.length);
    state.counts=data?.counts||state.counts||{};
    state.listLoaded=true;
    renderList();
    connection(`已連線｜顯示 ${state.items.length}／${state.total} 篇`);
    if(!append)loadPlatforms(loadId);
    return true;
  }catch(error){
    if(loadId!==state.loadId)return false;
    connection('連線失敗',true);
    if(!append){
      const root=$('#listRoot');
      state.listLoaded=false;
      renderQuickFilters();
      if(root){delete root.dataset.renderSignature;root.innerHTML=`<section class="card empty-state"><h3>貼文系統暫時無法載入</h3><p>${esc(error.message||error)}</p><button class="btn primary" data-refresh>重新連線</button></section>`;}
    }else{
      toast(error.message||String(error),true);
    }
    return false;
  }finally{
    if(loadId===state.loadId){
      state.loading=false;
      refreshButtons.forEach(b=>b.disabled=false);
      doneMore();
      const queued=state.queuedLoad;
      state.queuedLoad=null;
      if(queued)load(queued);
    }
  }
}

async function loadAll(){
  // The API limits pages to 60; fetch every remaining page without silently truncating the list.
  // This is an opt-in visual inspection only: it never changes approvals or posts.
  if(state.loading||state.loadingAll||state.items.length>=state.total)return;
  const selectedStatus=state.status,selectedFilter=state.filter;
  state.loadingAll=true;
  renderList();
  try{
    while(state.items.length<state.total){
      if(state.status!==selectedStatus||state.filter!==selectedFilter)break;
      const before=state.items.length;
      const ok=await load({append:true,batchSize:60});
      if(!ok||state.items.length<=before)break; // failure/no progress: do not loop forever
    }
  }finally{
    state.loadingAll=false;
    renderList();
  }
}

// Scope focus management to the core create/edit/view/schedule dialogs.
let coreDialog=null;
function activateCoreModal(root,opener){
  const card=$('.xjw-modal-card',root),title=card?.querySelector('h2'),shell=$('.publish-shell');
  if(!card||!title)return;
  if(coreDialog)releaseCoreDialog(false);
  const dialog={card,title,opener:opener||document.activeElement,shell,wasInert:!!shell?.inert};
  coreDialog=dialog;
  title.id='publishingDialogTitle';
  title.tabIndex=-1;
  card.setAttribute('role','dialog');
  card.setAttribute('aria-modal','true');
  card.setAttribute('aria-labelledby',title.id);
  // Focus the title without opening the mobile software keyboard.
  title.focus({preventScroll:true});
  if(shell)shell.inert=true;
  // Optional review/package tools also use modalRoot. If another tool replaces
  // this card asynchronously, do not leave the underlying page inert forever.
  if(typeof MutationObserver==='function'){
    dialog.observer=new MutationObserver(()=>{
      if(coreDialog===dialog&&!card.isConnected)releaseCoreDialog(!root.querySelector('.xjw-modal-card'));
    });
    dialog.observer.observe(root,{childList:true,subtree:true});
  }
}
function releaseCoreDialog(restoreFocus){
  const dialog=coreDialog;
  coreDialog=null;
  if(!dialog)return;
  dialog.observer?.disconnect();
  if(dialog.shell)dialog.shell.inert=dialog.wasInert;
  if(restoreFocus){
    const restore=dialog.opener?.isConnected&&!dialog.opener.matches(':disabled')?dialog.opener:$('#searchInput');
    restore?.focus({preventScroll:true});
  }
}
function handleCoreModalKeys(event){
  const dialog=coreDialog;
  if(!dialog?.card.isConnected)return;
  if(event.key==='Escape'){
    event.preventDefault();
    closeModal();
    return;
  }
  if(event.key!=='Tab')return;
  const controls=$$('a[href],button,input,select,textarea,video[controls],[tabindex]',dialog.card).filter(el=>
    el.tabIndex>=0&&!el.matches(':disabled')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
  const active=document.activeElement,first=controls[0],last=controls.at(-1);
  if(!controls.length){
    event.preventDefault();dialog.title.focus({preventScroll:true});return;
  }
  if(!controls.includes(active)||(event.shiftKey?active===first:active===last)){
    event.preventDefault();(event.shiftKey?last:first).focus();
  }
}
function closeModal(){
  const root=$('#modalRoot');
  if(root)root.innerHTML='';
  releaseCoreDialog(true);
}

const IMAGE_UPLOAD_SOFT_LIMIT=680*1024;
const IMAGE_MAX_EDGE=1600;
function fileKey(file){return file?`${file.name}:${file.size}:${file.lastModified}`:'';}
async function decodeImageFile(file){
  if(typeof createImageBitmap==='function'){
    try{
      const bitmap=await createImageBitmap(file);
      return{source:bitmap,width:bitmap.width,height:bitmap.height,close:()=>bitmap.close?.()};
    }catch{}
  }
  return await new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>resolve({source:img,width:img.naturalWidth,height:img.naturalHeight,close:()=>URL.revokeObjectURL(url)});
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('無法讀取這張圖片；請改用 JPG、PNG 或 WebP。'));};
    img.src=url;
  });
}
async function canvasBlob(canvas,type='image/jpeg',quality=.88){
  return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('圖片壓縮失敗')),type,quality));
}
async function readImageUrlMetadata(value){
  const url=new URL(value,location.href);
  if(!['https:','http:'].includes(url.protocol))throw new Error('圖片網址必須使用 HTTP 或 HTTPS');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await fetch(url.href,{credentials:url.origin===location.origin?'same-origin':'omit',signal:controller.signal});
    if(!response.ok)throw new Error('圖片網址無法讀取');
    const blob=await response.blob();
    if(!blob.size||blob.size>12*1024*1024)throw new Error('圖片檔案大小不符合要求');
    const decoded=await decodeImageFile(blob);
    try{return{width:decoded.width,height:decoded.height,bytes:blob.size};}
    finally{decoded.close?.();}
  }catch(error){
    throw new Error('無法驗證圖片網址；請確認網址可讀取，或改用直接上傳圖片。');
  }finally{clearTimeout(timer);}
}
async function prepareUploadImage(file){
  const mime=String(file?.type||'').toLowerCase();
  if(!file)throw new Error('請先選擇圖片');
  if(!mime.startsWith('image/'))throw new Error('只能上傳圖片檔');
  const decoded=await decodeImageFile(file);
  try{
    const original={width:decoded.width||0,height:decoded.height||0};
    const directlySupported=/^image\/(jpeg|jpg|png|webp)$/.test(mime);
    if(directlySupported&&file.size<=IMAGE_UPLOAD_SOFT_LIMIT)return{file,width:original.width,height:original.height};
    let scale=Math.min(1,IMAGE_MAX_EDGE/Math.max(original.width||1,original.height||1));
    let width=Math.max(1,Math.round(original.width*scale));
    let height=Math.max(1,Math.round(original.height*scale));
    let blob=null;
    for(let pass=0;pass<5;pass++){
      const canvas=document.createElement('canvas');
      canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#F7F4ED';ctx.fillRect(0,0,width,height);
      ctx.drawImage(decoded.source,0,0,width,height);
      for(const quality of [.9,.84,.78,.72,.66,.6]){
        blob=await canvasBlob(canvas,'image/jpeg',quality);
        if(blob.size<=IMAGE_UPLOAD_SOFT_LIMIT)break;
      }
      if(blob&&blob.size<=IMAGE_UPLOAD_SOFT_LIMIT)break;
      width=Math.max(720,Math.round(width*.86));
      height=Math.max(720,Math.round(height*.86));
    }
    if(!blob||blob.size>IMAGE_UPLOAD_SOFT_LIMIT)throw new Error('圖片仍超過700KB，請換較小圖片');
    const name=(file.name||'post-image').replace(/\.[^.]+$/,'')+'.jpg';
    return{file:new File([blob],name,{type:'image/jpeg',lastModified:Date.now()}),width,height};
  }finally{decoded.close?.();}
}
function setUploadPreview(form,url){
  const img=form.querySelector('[data-image-upload-preview]');
  if(!img)return;
  if(url){img.src=url;img.hidden=false;}else{img.removeAttribute('src');img.hidden=true;}
}
async function uploadImageFile(form,file){
  const stateNode=form.querySelector('[data-image-upload-state]');
  const button=form.querySelector('[data-upload-image]');
  const done=setButtonBusy(button,'處理圖片中…');
  if(stateNode)stateNode.textContent='正在壓縮並上傳…';
  try{
    const prepared=await prepareUploadImage(file);
    const payload=new FormData();
    payload.append('file',prepared.file,prepared.file.name);
    payload.append('width',String(prepared.width||0));
    payload.append('height',String(prepared.height||0));
    const result=await api('/media-upload',{method:'POST',body:payload,timeout:30000});
    const urlInput=form.querySelector('[name="image_url"]');
    if(urlInput)urlInput.value=result.url||'';
    form.dataset.uploadedFileKey=fileKey(file);
    form.dataset.uploadedImageWidth=String(result.width||prepared.width||0);
    form.dataset.uploadedImageHeight=String(result.height||prepared.height||0);
    form.dataset.uploadedImageBytes=String(result.bytes||prepared.file.size||0);
    form.dataset.uploadedImageUrl=result.url||'';
    setUploadPreview(form,result.url||'');
    if(stateNode)stateNode.textContent=`已上傳 ${prepared.width||0}×${prepared.height||0}｜${Math.round((result.bytes||0)/1024)}KB`;
    toast('圖片已上傳並套用到貼文');
    return result;
  }catch(error){
    if(stateNode)stateNode.textContent=error.message||String(error);
    throw error;
  }finally{done();}
}

async function uploadOriginalForCarousel(file){
  if(!/^image\/(jpeg|jpg|png|webp)$/.test(String(file.type||'').toLowerCase())||!file.size||file.size>5*1024*1024)throw Error('每張原圖須為 JPG、PNG、WebP 且不超過 5 MB；不會自動壓縮');
  const localHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  const decoded=await decodeImageFile(file);
  const data=new FormData();
  try{data.append('file',file,file.name);data.append('width',String(decoded.width));data.append('height',String(decoded.height));}finally{decoded.close?.();}
  const result=await api('/media-upload?original=1',{method:'POST',body:data,timeout:60000});
  if(!result.original||result.sha256!==localHash||result.bytes!==file.size||!result.id||!result.url)throw Error('原圖上傳回執與檔案不一致，停止綁定');
  const readback=await fetch(result.url,{cache:'no-store',credentials:'same-origin'});
  if(!readback.ok)throw Error('原圖讀回失敗，停止綁定');
  const bytes=await readback.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(bytes.byteLength!==file.size||hash!==localHash)throw Error('原圖讀回 SHA-256 不一致，停止綁定');
  return{id:result.id,url:result.url,sha256:hash,bytes:result.bytes,width:result.width,height:result.height};
}
async function parseCarouselPackage(file,postId){
  if(!file||file.size<1||file.size>40*1024*1024)throw Error('匯入檔不得超過40 MB');
  const p=JSON.parse(await file.text());
  if(p.schema!=='xjw-carousel-import-v1'||p.post_id!==postId||!Array.isArray(p.items)||p.items.length<2||p.items.length>10||typeof p.caption!=='string'||!p.caption.trim()||p.caption.length>10000)throw Error('匯入檔格式或貼文識別不符');
  const verified=[],hashes=new Set();
  let total=0;
  for(const item of p.items){
    if(!/^[a-zA-Z0-9_.-]{1,120}$/.test(item.file||'')||!/^image\/(jpeg|png|webp)$/.test(item.mime||'')||!Number.isSafeInteger(item.bytes)||item.bytes<1||item.bytes>5*1024*1024||!(/^[a-f0-9]{64}$/).test(item.sha256||'')||hashes.has(item.sha256)||typeof item.alt!=='string'||item.alt.trim().length<8||item.alt.length>500||typeof item.base64!=='string'||item.base64.length!==4*Math.ceil(item.bytes/3))throw Error('匯入檔圖片資料不完整、重複或超出限制');
    total+=item.bytes;if(total>24*1024*1024)throw Error('整組原圖超出24 MB');
    const decoded=atob(item.base64),bytes=Uint8Array.from(decoded,x=>x.charCodeAt(0));
    if(bytes.byteLength!==item.bytes)throw Error('原圖位元組長度不符');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==item.sha256)throw Error('原圖 SHA-256 不一致，整組未匯入');
    const signature=item.mime==='image/png'?bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v):item.mime==='image/jpeg'?bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
    if(!signature)throw Error('圖片內容與格式不符');
    hashes.add(hash);
    verified.push({file:new File([bytes],item.file,{type:item.mime}),alt:item.alt.trim(),bytes:item.bytes,expectedSha256:hash});
  }
  return{caption:p.caption,items:verified};
}
function installCarouselEditor(form,post){
  const input=form.querySelector('[data-carousel-files]'),list=form.querySelector('[data-carousel-list]'),toggle=form.querySelector('[data-carousel-enable]');
  if(!input||!list||!toggle)return null;
  const packageInput=form.querySelector('[data-carousel-package]');
  const submit=form.querySelector('[data-submit-post]');
  const items=(Array.isArray(post.media_set)?post.media_set:[]).map(x=>({...x}));
  let enabled=items.length>0,busy=false;
  toggle.checked=enabled;toggle.disabled=enabled;
  function render(){
    input.disabled=!enabled||busy;
    if(packageInput)packageInput.disabled=busy||items.length>0;
    list.hidden=!enabled;
    form.querySelectorAll('[name="image_url"],[name="image_alt"],[name="image_file"],[data-upload-image]').forEach(el=>{el.disabled=enabled;});
    list.innerHTML=items.map((item,i)=>`<div class="field full" data-carousel-row="${i}"><img class="xjw-image-preview" src="${esc(item.url||'')}" alt="輪播第 ${i+1} 張預覽"><small>第 ${i+1} 張｜${Math.round((item.bytes||item.file?.size||0)/1024)} KB｜${item.sha256?'原圖已驗證':'待上傳'}</small><label>圖片替代文字<input data-carousel-alt="${i}" maxlength="500" value="${esc(item.alt||'')}" placeholder="描述此張圖片（至少8字）"></label><div class="xjw-actions"><button type="button" class="btn small" data-carousel-move="${i}:-1" ${i===0?'disabled':''}>上移</button><button type="button" class="btn small" data-carousel-move="${i}:1" ${i===items.length-1?'disabled':''}>下移</button><button type="button" class="btn small" data-carousel-remove="${i}">移除</button></div></div>`).join('')||'<p>請選取2至10張不同原圖。</p>';
  }
  toggle.addEventListener('change',()=>{if(busy)return;enabled=toggle.checked;render();});
  packageInput?.addEventListener('change',async()=>{
    if(busy||items.length||!packageInput.files?.[0])return;
    busy=true;if(submit)submit.disabled=true;render();
    try{
      const imported=await parseCarouselPackage(packageInput.files[0],post.id);
      if(!form.isConnected)return;
      const previews=[];
      try{for(const item of imported.items)previews.push({...item,url:URL.createObjectURL(item.file)});}
      catch(error){for(const item of previews)URL.revokeObjectURL(item.url);throw error;}
      items.push(...previews);form.querySelector('[name="copy"]').value=imported.caption;
      enabled=true;toggle.checked=true;toggle.disabled=true;
      toast('原圖順序、SHA-256、替代文字與文案已載入；確認預覽後儲存，仍須正式審核');
    }catch(error){toast(error.message||String(error),true);}
    finally{busy=false;packageInput.value='';if(submit)submit.disabled=false;render();}
  });
  input.addEventListener('change',()=>{
    if(busy)return;
    const files=Array.from(input.files||[]);
    if(items.length+files.length>10){toast('輪播最多10張；發布仍須檢查各平台上限',true);input.value='';return;}
    if(files.some(f=>!/^image\/(jpeg|jpg|png|webp)$/.test(f.type)||!f.size||f.size>5*1024*1024)){toast('每張原圖須為 JPG、PNG、WebP 且不超過5 MB',true);input.value='';return;}
    for(const file of files)items.push({file,url:URL.createObjectURL(file),alt:'',bytes:file.size});
    input.value='';render();
  });
  list.addEventListener('input',e=>{const i=e.target.dataset.carouselAlt;if(i!==undefined&&items[i])items[i].alt=e.target.value;});
  list.addEventListener('click',e=>{
    if(busy)return;
    const remove=e.target.closest('[data-carousel-remove]'),move=e.target.closest('[data-carousel-move]');
    if(remove){const i=Number(remove.dataset.carouselRemove);if(items[i]?.file)URL.revokeObjectURL(items[i].url);items.splice(i,1);render();}
    if(move){const [i,d]=move.dataset.carouselMove.split(':').map(Number),j=i+d;if(j>=0&&j<items.length){[items[i],items[j]]=[items[j],items[i]];render();}}
  });
  render();
  return{get enabled(){return enabled;},async prepare(){
    if(items.length<2||items.length>10||items.some(x=>String(x.alt||'').trim().length<8))throw Error('輪播須有2至10張原圖，每張替代文字至少8字');
    busy=true;input.disabled=true;toggle.disabled=true;
    const controls=list.querySelectorAll('button,input');controls.forEach(el=>el.disabled=true);
    try{
      for(let i=0;i<items.length;i++){
        if(items[i].file){
          const old=items[i];const saved=await uploadOriginalForCarousel(old.file);
          if(old.expectedSha256&&saved.sha256!==old.expectedSha256)throw Error('匯入原圖與正式上傳回執不一致');
          URL.revokeObjectURL(old.url);items[i]={...saved,alt:old.alt};
        }
      }
      if(new Set(items.map(x=>x.sha256)).size!==items.length)throw Error('輪播包含相同原圖，請移除重複項');
      return items.map(({id,sha256,alt})=>({id,sha256,alt:alt.trim()}));
    }finally{busy=false;toggle.disabled=Array.isArray(post.media_set)&&post.media_set.length>0;render();}
  }};
}
function selectedPlatforms(form){
  return $$('[name="platforms"]:checked',form).map(i=>i.value);
}

async function openExistingPostForm(id,button){
  if(button.disabled)return;
  if(state.maintenanceReadonly){toast('系統整理期間為唯讀模式；新增與修改暫時鎖定。',true);return;}
  const done=setButtonBusy(button,'讀取編輯資料…');
  try{
    // The list projection intentionally omits the ordered original media.
    // Do not open a potentially destructive single-image form on read failure.
    const latest=await api(`/posts/${encodeURIComponent(id)}`,{timeout:12000});
    if(!latest||latest.id!==id||!Array.isArray(latest.media_set)||!latest.updated_at)
      throw Error('未取得完整貼文版本，未開啟編輯。請重新載入後再試。');
    if(latest.partial_public_receipt_hold||latest.published_at||['published','archived','manual_required','scheduled'].includes(latest.status))
      throw Error('已排程、發布、封存或人工接手的貼文不可編輯。');
    openPostForm(latest,button);
  }catch(error){
    toast(error.message||String(error),true);
  }finally{
    done();
  }
}

function openPostForm(post=null,opener){
  if(state.maintenanceReadonly){toast('系統整理期間為唯讀模式；新增與修改暫時鎖定。',true);return;}
  const edit=!!post;
  // Threads requires a separately verified Metricool route; never add
  // it to a new draft automatically. Edits preserve user-selected choices.
  const newPostDefaults=['Facebook','Instagram'];
  const root=$('#modalRoot');
  if(!root)return;
  root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-close-modal></div><form class="xjw-modal-card" id="postForm">
    <h2>${edit?'重新編輯貼文':'新增貼文草稿'}</h2>
    ${edit&&post.status!=='draft'?'<div class="xjw-warning">儲存修改後會退回草稿，16項圖文核准會自動失效，必須重新審核。</div>':''}
    <div class="form-grid">
      <label class="field full"><span>標題</span><input name="title" required value="${esc(post?.title||'')}"></label>
      <label class="field full"><span>主標</span><input name="headline" value="${esc(post?.headline||'')}"></label>
      <label class="field full"><span>文案</span><textarea name="copy" required>${esc(post?.copy||'')}</textarea></label>
      <label class="field"><span>分類</span><input name="category" value="${esc(post?.category||'日常節奏')}"></label>
      <label class="field"><span>圖片網址</span><input name="image_url" type="url" value="${esc(post?.image_url||'')}"></label>
    <div class="field full xjw-direct-image-upload"><span>直接上傳圖片</span><input name="image_file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif"><div class="xjw-actions"><button type="button" class="btn small" data-upload-image>上傳並套用</button><small data-image-upload-state>手機可直接從照片選擇；系統會自動壓縮到700KB以下。</small></div><img class="xjw-image-preview" data-image-upload-preview ${post?.image_url?`src="${esc(post.image_url)}"`:'hidden'} alt="圖片上傳預覽"></div>
      <label class="field full"><span>圖片說明</span><input name="image_alt" value="${esc(post?.image_alt||'')}"></label>
      ${edit?`<fieldset class="field full"><legend>完整輪播原圖</legend><label class="check-label"><input type="checkbox" data-carousel-enable> 使用多張核准原圖（不壓縮）</label><small>可追加、移除與調整順序，每張原圖最多5 MB，至少2張。儲存後須重新審核。</small><label class="field full"><span>一鍵載入已核對的輪播素材檔（JSON）</span><input type="file" data-carousel-package accept="application/json,.json"><small>原圖、順序、文案及替代文字一次載入，先核對每張SHA-256；不會直接發布。已有輪播時不得用此功能覆蓋。</small></label><input type="file" data-carousel-files multiple accept="image/jpeg,image/png,image/webp"><div data-carousel-list></div></fieldset>`:'<small class="field full">如需完整輪播，先建立草稿，再開啟編輯。</small>'}
      <fieldset class="field full"><legend>發布平台</legend>${['Facebook','Instagram','Threads','LINE OA','LINE VOOM','Google 商家'].map(name=>`<label class="check-label"><input type="checkbox" name="platforms" value="${name}" ${(post?.platforms||newPostDefaults).includes(name)?'checked':''}> ${name}</label>`).join('')}</fieldset>
    </div>
    <div class="xjw-modal-footer"><button type="button" class="btn" data-close-modal>取消</button><button class="btn primary" data-submit-post>${edit?'儲存並退回草稿':'儲存草稿'}</button></div>
  </form></div>`;

  activateCoreModal(root,opener);
  const form=$('#postForm');
  const carousel=edit?installCarouselEditor(form,post):null;
const fileInput=form?.querySelector('[name="image_file"]');
const uploadButton=form?.querySelector('[data-upload-image]');
fileInput?.addEventListener('change',()=>{
  const file=fileInput.files?.[0];
  const status=form.querySelector('[data-image-upload-state]');
  if(status)status.textContent=file?`已選擇：${file.name}（儲存時若尚未上傳會自動處理）`:'手機可直接從照片選擇；系統會自動壓縮到700KB以下。';
  if(file){
    const local=URL.createObjectURL(file);
    setUploadPreview(form,local);
    setTimeout(()=>URL.revokeObjectURL(local),120000);
  }
});
uploadButton?.addEventListener('click',async()=>{
  const file=fileInput?.files?.[0];
  if(!file){toast('請先選擇圖片',true);return;}
  try{await uploadImageFile(form,file);}catch(error){toast(error.message||String(error),true);}
});

  $('#postForm')?.addEventListener('submit',async e=>{
    e.preventDefault();
    const form=e.currentTarget;
    const button=form.querySelector('[data-submit-post]');
    const done=setButtonBusy(button,'儲存中…');
    try{
      const chosen=selectedPlatforms(form);
      if(!chosen.length)throw Error('請先明確選擇至少一個發布平台，才能儲存草稿。');
      if(carousel?.enabled){
        if(chosen.some(x=>!['Facebook','Instagram','Threads'].includes(x)))throw Error('輪播僅支援 Facebook、Instagram、Threads');
        const mediaSet=await carousel.prepare();
        const body=Object.fromEntries(new FormData(form).entries());delete body.image_file;
        body.platforms=chosen;body.media_set=mediaSet;body.expected_updated_at=post.updated_at;
        await api(`/posts/${encodeURIComponent(post.id)}`,{method:'PUT',body:JSON.stringify(body),timeout:30000});
        closeModal();toast('完整輪播已保存，請重新審核');await load();return;
      }
      const selectedFile=form.querySelector('[name="image_file"]')?.files?.[0];
      if(selectedFile&&form.dataset.uploadedFileKey!==fileKey(selectedFile))await uploadImageFile(form,selectedFile);
      const body=Object.fromEntries(new FormData(form).entries());
      delete body.image_file;
      const imageUrl=String(body.image_url||'').trim();
      if(imageUrl&&imageUrl===form.dataset.uploadedImageUrl){
        body.image_width=Number(form.dataset.uploadedImageWidth||0);
        body.image_height=Number(form.dataset.uploadedImageHeight||0);
        body.image_bytes=Number(form.dataset.uploadedImageBytes||0);
        body.image_source='貼文中心直接上傳｜使用者人工指定';
      }else if(imageUrl&&(imageUrl!==String(post?.image_url||'').trim()||!post?.image_width||!post?.image_height||!post?.image_bytes)){
        const metadata=await readImageUrlMetadata(imageUrl);
        body.image_width=metadata.width;body.image_height=metadata.height;body.image_bytes=metadata.bytes;
      }else if(!imageUrl){
        body.image_width=0;body.image_height=0;body.image_bytes=0;
      }
      body.platforms=chosen;
      await api(edit?`/posts/${encodeURIComponent(post.id)}`:'/posts',{
        method:edit?'PUT':'POST',body:JSON.stringify(body)
      });
      closeModal();
      toast(edit?'貼文已更新並退回草稿':'貼文草稿已新增');
      await load();
    }catch(error){
      toast(error.message||String(error),true);
      done();
    }
  });
}

async function deliveries(id){
  try{
    return await api(`/posts/${encodeURIComponent(id)}/deliveries`,{timeout:12000});
  }catch{
    return null;
  }
}

async function openPostView(post,button){
  const done=setButtonBusy(button,'讀取中…');
  try{
    const [latest,d]=await Promise.all([
      api(`/posts/${encodeURIComponent(post.id)}`,{timeout:12000}),
      deliveries(post.id)
    ]);
    const rows=d?.platforms||[];
    const root=$('#modalRoot');
    if(!root)return;
    const p=latest||post;
    root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-close-modal></div><div class="xjw-modal-card">
      <h2>${esc(p.title||'貼文')}</h2>
      <div class="xjw-meta"><span class="status-pill ${esc(p.status)}">${esc(statusLabel(p.status))}</span><span>${esc((p.platforms||[]).join('／'))}</span></div>
      ${postMediaPreview(p)}
      <h3>文案</h3><div class="xjw-copy">${esc(p.copy||'')}</div>
      ${(p.partial_public_receipt_hold||post.partial_public_receipt_hold)?.partial===true?`<div class="xjw-warning" role="status"><strong>外部發布回執核對中（本地回執仍待確認）</strong><br>${esc((p.partial_public_receipt_hold||post.partial_public_receipt_hold).reason)}</div>`:''}
      <h3>各平台發布結果</h3>
      ${rows.length?`<div class="delivery-list">${rows.map(r=>`<div class="delivery-row"><strong>${esc(r.platform)}</strong><span>${esc(statusLabel(r.status))}</span><small>${esc(r.remote_id||r.error_text||'')}</small></div>`).join('')}</div>`:'<p class="muted">尚無發布紀錄。</p>'}
      ${p.status==='manual_required'?`<div class="xjw-warning">部分平台尚未取得可採信的發布回執。請開啟「人工發布查核資料」，到官方平台逐一確認；結果不明時不得重發，也不得直接把整篇貼文補登成已發布。</div>`:''}
      <div class="xjw-modal-footer"><button class="btn" data-close-modal>關閉</button></div>
    </div></div>`;
    activateCoreModal(root,button);
  }catch(error){
    toast(error.message||String(error),true);
  }finally{
    done();
  }
}

function openSchedule(post,opener){
  if(state.maintenanceReadonly){toast('系統整理期間為唯讀模式；排程暫時鎖定。',true);return;}
  const suggested=post.scheduled_at||post.proposed_scheduled_at||nextSlot();
  const root=$('#modalRoot');
  if(!root)return;
  root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-close-modal></div><form class="xjw-modal-card" id="scheduleForm">
    <h2>${post.status==='scheduled'?'修改排程時間':'安排貼文時間'}</h2>
    <p>${esc(post.title)}</p>
    <div class="xjw-schedule-presets"><button type="button" class="btn" data-schedule-preset="next">下一個固定時段</button><button type="button" class="btn" data-schedule-preset="following">再下一個固定時段</button><button type="button" class="btn green" data-publish-now-from-modal>立即發布</button></div>
    <label class="field full"><span>日期與時間（台灣時間）</span><input id="scheduleAt" type="datetime-local" required value="${esc(localInput(suggested))}"></label>
    <div class="xjw-warning">固定建議時段為週二／週五 10:00（台灣時間）；特殊週可另訂週日10:00。立即發布不受固定時段限制，但手動修改時間與立即發布都須通過完整16項品質審核，以及使用者對當前圖文版本的正式人工核准。</div>
    <div class="xjw-modal-footer"><button type="button" class="btn" data-close-modal>取消</button><button class="btn primary" data-save-schedule>儲存排程</button></div>
  </form></div>`;

  activateCoreModal(root,opener);
  const input=$('#scheduleAt');
  $$('[data-schedule-preset]').forEach(b=>b.addEventListener('click',()=>{
    input.value=localInput(nextSlot(b.dataset.schedulePreset));
  }));
  $('[data-publish-now-from-modal]')?.addEventListener('click',()=>{
    closeModal();
    publishNow(post.id);
  });
  $('#scheduleForm')?.addEventListener('submit',async e=>{
    e.preventDefault();
    const button=e.currentTarget.querySelector('[data-save-schedule]');
    const done=setButtonBusy(button,'儲存中…');
    const iso=taipeiLocalToIso(input.value);
    try{
      await api(`/posts/${encodeURIComponent(post.id)}/status`,{
        method:'POST',body:JSON.stringify({status:'scheduled',scheduled_at:iso})
      });
      closeModal();
      toast('排程已儲存');
      await load();
    }catch(error){
      toast(error.message||String(error),true);
      done();
    }
  });
}

async function changeStatus(id,status,button){
  if(state.maintenanceReadonly){toast('系統整理期間為唯讀模式；狀態變更暫時鎖定。',true);return;}
  const done=setButtonBusy(button,'更新中…');
  try{
    await api(`/posts/${encodeURIComponent(id)}/status`,{method:'POST',body:JSON.stringify({status})});
    toast(status==='pending_review'?'已交給AI審核':status==='draft'?'已退回草稿／取消排程':'狀態已更新');
    await load();
  }catch(error){
    toast(error.message||String(error),true);
    done();
  }
}

async function publishNow(id,button){
  if(state.maintenanceReadonly){toast('系統整理期間為唯讀模式；立即發布暫時鎖定。',true);return;}
  if(!confirm('確認立即發布這篇已核准貼文？只有正式平台回執才算發布成功，結果不明時要人工查核且不能直接重發。'))return;
  const done=setButtonBusy(button,'發布中…');
  try{
    const result=await api(`/posts/${encodeURIComponent(id)}/publish-now`,{method:'POST',body:'{}',timeout:30000});
    toast(result?.message||'立即發布處理完成');
    await load();
  }catch(error){
    toast(error.message||String(error),true);
    done();
  }
}

function debounce(fn,ms=320){
  let timer;
  return(...args)=>{
    clearTimeout(timer);
    timer=setTimeout(()=>fn(...args),ms);
  };
}

async function loadMe(){
  try{
    state.me=await api('/me',{timeout:8000});
    state.maintenanceReadonly=Boolean(state.me?.maintenance_readonly||state.me?.maintenance_no_login);
    applyMaintenanceMode();
    $('#userState').textContent=state.maintenanceReadonly?'系統整理模式（唯讀）':(state.me?.display_name||state.me?.email||'已登入');
  }catch(error){
    $('#userState').textContent='登入驗證失敗';
    toast(error.message||String(error),true);
  }
}

function bind(){
  document.addEventListener('keydown',handleCoreModalKeys);
  document.addEventListener('click',e=>{
    const close=e.target.closest('[data-close-modal]');
    if(close){closeModal();return;}
    const refresh=e.target.closest('[data-refresh]');
    if(refresh){load();return;}
    const more=e.target.closest('[data-load-more]');
    if(more){if(!state.loadingAll)load({append:true});return;}
    const all=e.target.closest('[data-load-all]');
    if(all){loadAll();return;}
    const add=e.target.closest('[data-add-post]');
    if(add){openPostForm(null,add);return;}
    const missing=e.target.closest('[data-filter-missing-media]');
    if(missing){
      if(!state.listLoaded)return;
      state.missingMedia=!state.missingMedia;
      renderList();
      return;
    }
    const metric=e.target.closest('[data-filter-status]');
    if(metric){
      state.status=state.status===metric.dataset.filterStatus?'all':metric.dataset.filterStatus;
      $('#statusFilter').value=state.status;
      state.filter=$('#searchInput').value;
      renderQuickFilters();
      load();
      return;
    }
    const view=e.target.closest('[data-post-view],[data-post-deliveries]');
    if(view){
      const id=view.dataset.postView||view.dataset.postDeliveries;
      const post=state.items.find(p=>p.id===id);
      if(post)openPostView(post,view);
      return;
    }
    const edit=e.target.closest('[data-post-edit]');
    if(edit){
      if(edit.dataset.postEdit)openExistingPostForm(edit.dataset.postEdit,edit);
      return;
    }
    const status=e.target.closest('[data-post-status]');
    if(status&&!status.disabled&&!status.dataset.contentAuditDisabled){changeStatus(status.dataset.id,status.dataset.postStatus,status);return;}
    const schedule=e.target.closest('[data-post-schedule]');
    if(schedule){
      if(schedule.disabled||schedule.dataset.contentAuditDisabled)return;
      const post=state.items.find(p=>p.id===schedule.dataset.postSchedule);
      if(post)openSchedule(post,schedule);
      return;
    }
    const publish=e.target.closest('[data-post-publish-now]');
    if(publish&&!publish.disabled&&!publish.dataset.contentAuditDisabled){publishNow(publish.dataset.postPublishNow,publish);}
  });

  const search=debounce(()=>{
    const value=$('#searchInput')?.value||'';
    if(state.filter===value)return;
    state.filter=value;
    load();
  },340);
  $('#searchInput')?.addEventListener('input',search);
  $('#statusFilter')?.addEventListener('change',e=>{
    state.status=e.target.value;
    state.filter=$('#searchInput').value;
    renderQuickFilters();
    load();
  });
  $('#clearFilters')?.addEventListener('click',()=>{
    state.filter='';
    state.status='all';
    state.missingMedia=false;
    renderQuickFilters();
    $('#searchInput').value='';
    $('#statusFilter').value='all';
    load();
  });
}

async function init(){
  bind();
  renderQuickFilters();
  renderPlatforms();
  if(window.XJWPublishingReadiness?.run)await window.XJWPublishingReadiness.run({full:false});
  await Promise.allSettled([loadMe(),load()]);
  document.documentElement.dataset.publishingRuntime='20260916-v20-direct-image-upload';
}

if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',init,{once:true});
}else{
  init();
}
