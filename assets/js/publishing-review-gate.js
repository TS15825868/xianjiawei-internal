(()=>{
  const VERSION='20261130-contextual-mascot-review-v8';
  const CHECKS=[
    ['brand','品牌與整體風格','符合仙加味正式品牌風格，沒有錯誤Logo／不合品牌元素'],
    ['product','產品','文案提到的產品與圖片中的產品完全一致'],
    ['specification','規格','產品容量、重量、包裝、數量與正式規格一致'],
    ['pricing_activity','價格／活動','若圖文出現價格、試喝或活動，內容與目前正式方案一致'],
    ['season','季節','圖片季節與文案一致；文案未指定時不亂加明顯季節'],
    ['weather','天氣','圖片天氣與文案一致；即時天氣貼文發布前會再確認'],
    ['occasion','場合','節慶、工作、居家、外出等場合與文案一致'],
    ['location','地點','萬華、門市、室內外等地點與文案一致'],
    ['scene_environment','情境／環境','背景、道具、料理或使用情境符合文案'],
    ['temperature','冷熱','溫熱、常溫、冷飲等呈現沒有與文案相反'],
    ['expression','表情','小老闆與角色表情符合貼文語氣'],
    ['action','動作','小老闆與角色動作真的對應文案，不是隨機姿勢'],
    ['mascot_companions','小老闆／夥伴','須實際核對使用者核准的正式角色原圖：2026-11-30新版單人精緻自然半寫實Q版小老闆為身份最高基準；實際核對同一人五官、臉型、短黑髮、神韻及兒童比例，依情境保留服裝、鞋褲、表情及動作。品牌制服選用，不強制圍裙或胸章；小鹿、小烏龜按需要加入，彼此分開，不強制同框。 舊圖仍可依當時核准證據與現況品質保留；新圖需用新版主圖覆核。若缺正式參考圖或看起來像不同人，這項不得勾選。'],
    ['physical_scale','產品比例尺寸','產品只等比例縮放；30cc、100g罐、180cc鋁袋與其他產品不得亂改大小比例'],
    ['duplicate','完整成圖／非拼湊／不重複','整張圖是單一完整設計，不是多張海報、卡片、角色裁片或產品圖塊拼湊；不同主題不得反覆使用同一張泛用圖'],
    ['compliance_final','法規與最終確認','沒有療效宣稱、錯字、錯規格、錯資訊，整張圖可正式對外'],
  ];
  const esc=(v='')=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function toast(message,error=false){const root=document.getElementById('toastRoot');if(!root){if(error)alert(message);return}const n=document.createElement('div');n.className=`toast ${error?'error':''}`;n.textContent=message;root.appendChild(n);setTimeout(()=>n.remove(),4500)}
  async function api(path,options={}){
    const {timeout=15000,...requestOptions}=options;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await fetch(`/api${path}`,{credentials:'same-origin',cache:'no-store',...requestOptions,signal:controller.signal,headers:{...(options.body?{'content-type':'application/json'}:{}),...(options.headers||{})}});
      const text=await response.text();let data={};try{data=text?JSON.parse(text):{}}catch{throw new Error(`伺服器未回傳有效JSON（HTTP ${response.status}；${(response.headers.get('content-type')||'未標示內容類型').split(';')[0]}）。尚未取得成功回執，請先讀回審核紀錄，勿直接重送。`)}
      if(!response.ok){const details=Array.isArray(data.details)&&data.details.length?`：${data.details.join('；')}`:'';throw new Error((data.error||data.detail||data.message||`HTTP ${response.status}`)+details)}
      return data;
    }catch(error){if(error.name==='AbortError')throw new Error('圖文檢查連線逾時，請重新檢查');throw error}finally{clearTimeout(timer)}
  }
  function validateAudit(result,ids){
    if(!result||!Array.isArray(result.items)||!Number.isInteger(result.total)||result.total!==result.items.length||!Number.isInteger(result.problem_count))throw new Error('圖文檢查結果不完整，請重新檢查');
    const found=new Set();
    for(const item of result.items){if(!item||typeof item.id!=='string'||found.has(item.id)||typeof item.ok!=='boolean'||!Array.isArray(item.errors)||(item.ok&&item.errors.length))throw new Error('圖文檢查結果不完整，請重新檢查');found.add(item.id)}
    if(result.problem_count!==result.items.filter(item=>!item.ok).length||ids.some(id=>!found.has(id)))throw new Error('圖文檢查結果不完整，請重新檢查');
    return result;
  }
  function cardId(button){return button?.dataset?.id||button?.closest('.publish-card,.xjw-row')?.querySelector('[data-post-view]')?.dataset?.postView||''}
  function cardFor(id){return [...document.querySelectorAll('.publish-card,.xjw-row')].find(card=>card.querySelector('[data-post-view]')?.dataset?.postView===id)||null}
  function matchesCardVersion(item,card){return Boolean(card?.dataset.auditUpdatedAt&&item?.post_updated_at===card.dataset.auditUpdatedAt&&item?.post_status===card.dataset.status)}
  function auditBox(card){return card?.querySelector('.xjw-danger,.xjw-warning,.xjw-ok')||null}
  function auditSummary(problem,total){
    const root=document.getElementById('readinessSummary');if(!root)return;
    let chip=root.querySelector('[data-content-audit-summary]');if(!chip){chip=document.createElement('span');chip.dataset.contentAuditSummary='1';root.appendChild(chip)}
    chip.className=`readiness-chip ${problem?'bad':'ok'}`;
    chip.innerHTML=`<strong>全庫圖文完整檢查</strong><small>${problem?`${problem}／${total} 篇需修正`:`${total} 篇自動檢查通過`}</small>`;
  }
  function visibleAuditSummary(problem,total,held=0){
    const root=document.getElementById('readinessSummary');if(!root)return;
    let chip=root.querySelector('[data-visible-content-audit]');
    if(!chip){chip=document.createElement('span');chip.dataset.visibleContentAudit='1';root.appendChild(chip)}
    chip.className='readiness-chip '+(problem===null||problem?'bad':held?'':'ok');
    const holdNote=held?held+' 篇回執待核對（僅供查看；不列入圖文檢查）':'';
    const result=problem===null?'目前可見貼文檢查未完成':total?'目前可見貼文：'+problem+'／'+total+' 篇需修正（對照完整歷史）':'';
    chip.textContent=result?[result,holdNote].filter(Boolean).join('；'):'目前可見貼文：'+holdNote;
    // This only records which exact visible DOM scope owns these display chips;
    // it is never a PASS, review evidence, or permission to mutate a post.
    scopedSummarySignature=signatureFor(getVisibleCards());
  }
  const AUDIT_ACTIONS='[data-post-status="pending_review"],[data-post-status="approved"],[data-post-schedule],[data-post-publish-now],[data-post-approve-now]';
  function lockAuditActions(card,message){
    card.querySelectorAll(AUDIT_ACTIONS).forEach(button=>{
      if(button.dataset.contentAuditDisabled!=='1'){
        button.dataset.contentAuditDisabled='1';
        button.dataset.contentAuditOriginalTitle=button.title||'';
      }
      button.disabled=true;button.title=message;
    });
  }
  function restoreAction(button){
    button.disabled=Boolean(button.dataset.contentAuditDisabled||button.dataset.xjwSafetyDisabled||button.dataset.xjwPlatformDisabled||button.dataset.xjwOfflineDisabled||button.dataset.xjwActionBusy);
  }
  // This flag is rendered from the server's exact partial-public-receipt hold.
  // A held row is read-only, not a successful audit or a released receipt.
  const isReceiptHeld=card=>card.dataset.partialPublicReceiptHold==='1';
  function markReceiptHeld(card){
    card.dataset.contentAudit='held';
    card.dataset.externalPublishedHold='1';
    card.querySelectorAll('[data-xjw-regenerate],[data-xjw-regeneration-return],[data-ai-evidence],[data-original-review]').forEach(button=>button.remove());
    lockAuditActions(card,'外部發布回執核對中，暫不可操作');
  }
  function applyAudit(item){
    const card=cardFor(item.id);if(!card||!matchesCardVersion(item,card))return;
    if(isReceiptHeld(card)){markReceiptHeld(card);return;}
    const errors=Array.isArray(item.errors)?item.errors:[];
    card.dataset.contentAudit=item.ok?'ok':'blocked';
    const flow=item.quality_flow;
    if(flow&&flow.state!=='NOT_IN_REVIEW'){
      card.dataset.aiQualityFlow=flow.state;
      const pill=card.querySelector('.status-pill');
      if(pill&&card.dataset.status!=='scheduled'&&card.dataset.status!=='published'){
        pill.textContent=flow.quality_complete?(flow.state==='AI_QUALITY_COMPLETE_WITH_ACCEPTED_GAPS'?'AI審核完成（保留缺件）':'AI審核完成'):(flow.state==='AI_REPAIR_REQUIRED'?'AI自動修復':'AI自動補證');
      }
      if(flow.quality_complete)card.querySelectorAll('[data-post-status="approved"]').forEach(button=>{button.textContent='另行發布核准';const title='品質審核已完成；此按鈕僅供另行取得正式發布授權，並非例行品質待審。';if(button.dataset.contentAuditDisabled==='1')button.dataset.contentAuditOriginalTitle=title;else button.title=title});
    }
    const externalHold=item.publication_reconciliation_required===true||card.dataset.partialPublicReceiptHold==='1';
    card.dataset.externalPublishedHold=externalHold?'1':'0';
    // Never offer generation/re-submission actions for a D1 row whose
    // same publication already has public platform receipts.
    if(externalHold){
      card.querySelectorAll('[data-xjw-regenerate],[data-xjw-regeneration-return],[data-ai-evidence],[data-original-review]').forEach(button=>button.remove());
    }
    const box=auditBox(card);
    if(box){
      box.className=item.ok?'xjw-ok':'xjw-danger';
      box.innerHTML=item.ok?'<strong>圖文完整檢查（不會發布）</strong><br>產品、重複圖、季節／天氣與明確情境自動預檢通過；仍須取得完整16項 AI 審核證據或人工核准。':`<strong>圖文完整檢查未通過（不會發布）</strong><br>${errors.map(esc).join('；')}`;
    }
    if(box&&item.ok&&flow&&flow.state!=='NOT_IN_REVIEW'){
      box.className=flow.quality_complete?'xjw-ok':'xjw-warning';
      box.innerHTML='<strong>'+esc(flow.quality_complete?'AI自動品質審核完成':'AI自動審核處理中')+'</strong><br>'+esc(flow.reason)+'；品質證據與發布授權分開判斷，此結果不代表已取得發布授權。';
    }
    if(!item.ok||externalHold||card.dataset.imageBroken==='true'){
      lockAuditActions(card,externalHold?'外部發布回執核對中，暫不可操作':card.dataset.imageBroken==='true'?'圖片載入失敗，暫不可審核或發布':'圖文完整檢查未通過：'+errors.join('；'));
      return;
    }
    card.querySelectorAll(AUDIT_ACTIONS).forEach(button=>{
      // A server content pass cannot erase a local image/card defect or other guard.
      if(button.dataset.contentAuditLocalDisabled==='1'){button.title='本卡基本圖文檢查尚未通過；請先修正。';return;}
      if(button.dataset.contentAuditDisabled==='1'){
        delete button.dataset.contentAuditDisabled;
        button.title=button.dataset.contentAuditOriginalTitle||'';
        delete button.dataset.contentAuditOriginalTitle;
        restoreAction(button);
      }
    });
  }
  async function auditIds(ids){
    const unique=[...new Set(ids.filter(Boolean))];if(!unique.length)return{items:[],problem_count:0,total:0};
    const items=[];
    for(let offset=0;offset<unique.length;offset+=4){
      const batch=unique.slice(offset,offset+4);
      const result=validateAudit(await api(`/posts/content-audit?ids=${encodeURIComponent(batch.join(','))}`,{timeout:15000}),batch);
      items.push(...result.items);
    }
    return validateAudit({items,total:items.length,problem_count:items.filter(item=>!item.ok).length},unique);
  }
  let auditRun=0;
  let auditTimer=null;
  let lastAuditSignature='';
  let lastAuditAt=0;
  let fullAuditCache={at:0,result:null};
  let visibleAuditCache={signature:"",at:0,result:null};
  let fullAuditInFlight=null;
  let visibleAuditInFlight=null;
  const maintenanceReadonly=()=>document.documentElement.dataset.maintenanceReadonly==='true';
  async function fullAudit(){
    if(fullAuditInFlight)return fullAuditInFlight;
    fullAuditInFlight=scanLibrary();
    try{return await fullAuditInFlight}finally{fullAuditInFlight=null}
  }
  async function scanLibrary(){
    if(fullAuditCache.result&&Date.now()-fullAuditCache.at<60000)return fullAuditCache.result;
    const items=[];let offset=0,libraryTotal=null;
    const started=Date.now();
    while(true){
      if(Date.now()-started>90000)throw new Error("全庫檢查超過時間上限，結果未完成");
      const page=validateAudit(await api(`/posts/content-audit?all=1&limit=4&offset=${offset}`,{timeout:15000}),[]);
      if(!Number.isInteger(page.library_total)||page.library_total<0||page.offset!==offset||
        (libraryTotal!==null&&page.library_total!==libraryTotal))throw new Error('圖文檢查清單已變更，請重新檢查');
      libraryTotal=page.library_total;items.push(...page.items);
      if(page.next_offset===null)break;
      if(!Number.isInteger(page.next_offset)||page.next_offset!==offset+page.items.length||page.next_offset<=offset)
        throw new Error('圖文檢查分頁不完整，請重新檢查');
      offset=page.next_offset;
    }
    if(items.length!==libraryTotal)throw new Error('圖文檢查結果不完整，請重新檢查');
    const result=validateAudit({items,total:items.length,problem_count:items.filter(item=>!item.ok).length},[]);
    fullAuditCache={at:Date.now(),result};
    return result;
  }
  function scheduleAudit(delay=160){clearTimeout(auditTimer);auditTimer=setTimeout(auditVisible,delay)}
  function rootRemoveAuditError(){document.querySelector('[data-content-audit-error]')?.remove()}
  const getVisibleCards=()=>[...document.querySelectorAll('.publish-card,.xjw-row')];
  const signatureFor=cards=>cards.map(card=>[card.querySelector('[data-post-view]')?.dataset?.postView||'',card.dataset.status||'',card.dataset.auditUpdatedAt||'',card.dataset.partialPublicReceiptHold||'',card.querySelector('h3')?.textContent||'',card.querySelector('.xjw-copy')?.textContent||'',card.querySelector('img')?.getAttribute('src')||'',card.querySelector('img')?.getAttribute('alt')||''].join('|')).join('||');
  let activeVisibleSignature='';
  let scopedSummarySignature=null;
  function isScopedSummaryCurrent(){
    return scopedSummarySignature!==null&&scopedSummarySignature===signatureFor(getVisibleCards());
  }
  function clearScopedAuditSummary(){
    document.querySelector('[data-visible-content-audit]')?.remove();
    document.querySelector('[data-ai-quality-flow-summary]')?.remove();
    rootRemoveAuditError();
    scopedSummarySignature=null;
  }
  async function auditVisible(){
    const signature=signatureFor(getVisibleCards());
    if(visibleAuditInFlight){
      if(signature===activeVisibleSignature)return visibleAuditInFlight;
      await visibleAuditInFlight;
      // Only rerun for a genuinely different version, not a duplicate render.
      if(signature!==signatureFor(getVisibleCards()))return;
      return auditVisible();
    }
    activeVisibleSignature=signature;
    visibleAuditInFlight=auditVisibleNow();
    try{return await visibleAuditInFlight}finally{visibleAuditInFlight=null}
  }
  async function auditVisibleNow(){
    if(maintenanceReadonly())return;
    const run=++auditRun;
    const cards=getVisibleCards();
    const signature=signatureFor(cards);
    const heldCards=cards.filter(isReceiptHeld);
    const selectedCards=cards.filter(card=>!isReceiptHeld(card));
    const ids=selectedCards.map(card=>card.querySelector('[data-post-view]')?.dataset?.postView||'').filter(Boolean);
    if(signature!==lastAuditSignature){
      fullAuditCache={at:0,result:null};
      document.querySelector("[data-content-audit-summary]")?.remove();
      clearScopedAuditSummary();
    }
    heldCards.forEach(markReceiptHeld);
    if(!ids.length){
      rootRemoveAuditError();
      document.querySelector('[data-ai-quality-flow-summary]')?.remove();
      if(heldCards.length)visibleAuditSummary(0,0,heldCards.length);
      else clearScopedAuditSummary();
      lastAuditSignature=signature;lastAuditAt=Date.now();
      visibleAuditCache={signature:"",at:0,result:null};
      return;
    }
    if(signature===lastAuditSignature&&Date.now()-lastAuditAt<60000&&selectedCards.every(card=>card.dataset.contentAudit==='ok'||card.dataset.contentAudit==='blocked'))return;
    // Only the selected, non-held cards are eligible for visible audit results.
    // The server still checks all archived/active history for these IDs; fullAudit is untouched.
    selectedCards.forEach(card=>{card.dataset.contentAudit='pending';lockAuditActions(card,'圖文檢查中，請稍候');});
    try{
      if(fullAuditInFlight)await fullAuditInFlight.catch(()=>null);
      const cached=visibleAuditCache.signature===signature&&Date.now()-visibleAuditCache.at<60000?visibleAuditCache.result:null;
      const visibleResult=cached||await auditIds(ids);
      // A changed filter or rerender can supersede this request. Do not show
      // a stale scope's error or apply its result to the new scope.
      if(signature!==signatureFor(getVisibleCards()))return;
      const matchesVisible=()=>ids.every(id=>matchesCardVersion(visibleResult.items.find(item=>item.id===id),cardFor(id)));
      if(!matchesVisible())throw new Error('貼文版本已變更，請重新整理');
      visibleAuditCache={signature,at:Date.now(),result:visibleResult};
      lastAuditSignature=signature;lastAuditAt=Date.now();
      if(run!==auditRun)return;
      rootRemoveAuditError();
      (visibleResult.items||[]).forEach(applyAudit);
      visibleAuditSummary(visibleResult.problem_count,visibleResult.total,heldCards.length);
      const qualityItems=visibleResult.items.filter(i=>i.quality_flow&&i.quality_flow.state!=='NOT_IN_REVIEW');
      const qualityDone=qualityItems.filter(i=>i.quality_flow.quality_complete).length;
      const root=document.getElementById('readinessSummary');
      if(root){let chip=root.querySelector('[data-ai-quality-flow-summary]');if(!chip){chip=document.createElement('span');chip.dataset.aiQualityFlowSummary='1';root.appendChild(chip)}chip.className='readiness-chip '+(qualityDone===qualityItems.length?'ok':'');chip.textContent='目前可見貼文'+(heldCards.length?'（不含回執待核對稿）':'')+' AI品質流程完成 '+qualityDone+'／'+qualityItems.length+'（不等於發布授權）';}
    }catch(error){
      if(run!==auditRun||signature!==signatureFor(getVisibleCards()))return;
      console.warn('目前可見貼文圖文檢查暫時無法載入',error);
      lastAuditSignature="";lastAuditAt=0;visibleAuditCache={signature:"",at:0,result:null};
      visibleAuditSummary(null,selectedCards.length,heldCards.length);
      document.querySelector('[data-ai-quality-flow-summary]')?.remove();
      const root=document.getElementById('readinessSummary');
      let warning=root?.querySelector('[data-content-audit-error]');
      if(root&&!warning){warning=document.createElement('span');warning.dataset.contentAuditError='1';warning.className='readiness-chip bad';root.appendChild(warning)}
      if(warning)warning.textContent='圖文檢查暫時無法完成，請重新整理後再審核或發布';
      selectedCards.forEach(card=>{
        card.dataset.contentAudit='blocked';
        lockAuditActions(card,'圖文檢查尚未完成，請重新整理後重試');
      });
    }
  }
  async function submitForReview(button){
    const id=cardId(button);if(!id){toast('找不到貼文ID，請重新整理',true);return}
    button.dataset.xjwActionBusy='1';button.disabled=true;const old=button.textContent;button.textContent='送審中…';
    try{
      await api(`/posts/${encodeURIComponent(id)}/status`,{method:'POST',body:JSON.stringify({status:'pending_review'})});
      toast('已交給AI審核；由自動化任務檢查、補證及修復，不需要逐篇人工品質審核。');
      document.querySelector('[data-refresh]')?.click();
    }catch(error){delete button.dataset.xjwActionBusy;restoreAction(button);button.textContent=old;toast(error.message||String(error),true)}
  }
  function render(post){
    const root=document.getElementById('modalRoot');if(!root)return;
    root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-review-close></div><div class="xjw-modal-card publishing-review-card"><h2>另行發布核准（16項完整圖文審核）</h2><p class="muted">這不是例行AI品質審核，而是獨立的正式發布授權。這次核准會綁定目前這份文案與圖片。之後只要文案或圖片修改，核准會自動失效，必須重新檢查。</p><div class="publishing-review-preview"><div><strong>${esc(post.title||'未命名貼文')}</strong><div class="publishing-review-copy">${esc(post.copy||post.headline||'尚無文案')}</div></div>${post.image_url?`<img src="${esc(post.image_url)}" alt="${esc(post.image_alt||post.title||'貼文候選圖')}" loading="eager" decoding="async">`:'<div class="xjw-danger">缺少圖片</div>'}</div><div class="publishing-review-checks">${CHECKS.map(([id,label,help])=>`<label class="publishing-review-check"><input type="checkbox" data-review-check="${id}"><span><strong>${label}</strong><small>${help}</small></span></label>`).join('')}</div><label class="publishing-review-match"><input type="checkbox" id="copyImageMatch"><span><strong>最終確認：文案與圖片一致</strong><small>產品、情境、季節、環境、冷熱、表情、動作、產品比例、重複圖片與完整視覺都已逐項比對。</small></span></label><div class="xjw-modal-footer"><button type="button" class="btn" data-review-close>取消</button><button type="button" class="btn green" id="reviewApprove" disabled>完成審核並核准</button></div></div></div>`;
    const boxes=[...root.querySelectorAll('[data-review-check]')],match=root.querySelector('#copyImageMatch'),approve=root.querySelector('#reviewApprove');
    const refresh=()=>{approve.disabled=!(boxes.every(box=>box.checked)&&match.checked&&post.image_url)};
    boxes.forEach(box=>box.addEventListener('change',refresh));match.addEventListener('change',refresh);
    root.querySelectorAll('[data-review-close]').forEach(node=>node.addEventListener('click',()=>{root.innerHTML=''}));
    approve.addEventListener('click',async()=>{approve.disabled=true;const old=approve.textContent;approve.textContent='審核送出中…';try{const checklist=Object.fromEntries(boxes.map(box=>[box.dataset.reviewCheck,box.checked]));await api(`/posts/${encodeURIComponent(post.id)}/status`,{method:'POST',body:JSON.stringify({status:'approved',review_checklist:checklist,copy_image_match:match.checked})});root.innerHTML='';toast('16項圖文審核完成，貼文已核准');document.querySelector('[data-refresh]')?.click()}catch(error){approve.disabled=false;approve.textContent=old;toast(error.message||String(error),true)}});
  }
  async function openReview(button){
    const id=cardId(button);if(!id){toast('找不到貼文ID，請重新整理',true);return}
    button.dataset.xjwActionBusy='1';button.disabled=true;const old=button.textContent;button.textContent='載入審核…';
    try{
      const audit=await auditIds([id]);const item=(audit.items||[])[0];if(item&&!item.ok)throw new Error('圖文完整檢查未通過：'+(item.errors||[]).join('；'));
      const post=await api(`/posts/${encodeURIComponent(id)}`);render(post)
    }catch(error){toast(error.message||String(error),true)}finally{delete button.dataset.xjwActionBusy;restoreAction(button);button.textContent=old}
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-post-prepare-human-review]');
    if(!button||button.disabled)return;
    event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
    const id=button.dataset.postPrepareHumanReview;
    button.disabled=true;const label=button.textContent;button.textContent='準備人工審核…';
    api('/posts/'+encodeURIComponent(id)+'/prepare-human-review',{method:'POST'})
      .then(()=>{toast('原文案和圖片保留，已返回AI品質流程。');document.querySelector('[data-refresh]')?.click()})
      .catch(error=>{button.disabled=false;button.textContent=label;toast(error.message||String(error),true)});
  },true);
  document.addEventListener('click',event=>{
    const submit=event.target.closest('[data-post-status="pending_review"]');
    if(submit&&!submit.disabled&&!submit.dataset.contentAuditDisabled){event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();submitForReview(submit);return}
    const button=event.target.closest('[data-post-status="approved"]');
    if(!button||button.disabled||button.dataset.contentAuditDisabled)return;
    event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();openReview(button);
  },true);
  // One explicit owner action; the server revalidates the version and evidence.
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-post-approve-now]');
    if(!button||button.disabled||button.dataset.contentAuditDisabled||maintenanceReadonly())return;
    event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
    const id=button.dataset.postApproveNow,old=button.textContent,immediate=button.dataset.approvalMode!=='schedule';
    button.dataset.xjwActionBusy='1';button.disabled=true;button.textContent='核對現版授權…';
    try{
      const audit=await auditIds([id]);
      if(!audit.items[0]?.ok)throw Error('圖文完整檢查未通過：'+(audit.items[0]?.errors||[]).join('；'));
      const context=await api('/posts/'+encodeURIComponent(id)+'/ai-quality-review',{timeout:30000});
      const fp=context.current?.content_fingerprint,history=context.historical_review||{};
      const review=(context.reviews||[])[0];
      if(history.archive_gap_state==='archive_only')throw Error('只有歷史素材缺件。請先在「提交 AI 審核證據 → 人工歷史去重覆核」確認本版缺件，再另行授權發布。');
      if((history.archive_gap_state==='collision_blocked'||history.archive_gap_state==='suspected_collision'))throw Error('有已知或疑似重複；請先查清楚，不能以缺件確認代替。');
      const gap=Boolean(history.may_accept_owner_gap||history.may_enter_human_review);
      if(!fp||!review?.matches_current_content||(!gap&&review.decision!=='AI_APPROVED'))throw Error('現版AI證據尚未完成，請先補證或處理真正的圖文錯誤');
      const action=immediate?'立即發布':'依既有候選時間安排發布';
      const message=(gap?'確認接受本版歷史圖片缺件（去重仍為DEFER）':'確認接受現版AI審核證據')+'，並授權目前圖文'+action+'至原指定平台？';
      if(!confirm(message))return;
      button.textContent='核准及提交發布中…';
      const result=await api('/posts/'+encodeURIComponent(id)+'/status',{method:'POST',timeout:60000,body:JSON.stringify({status:'approved',accept_ai_evidence:true,accept_owner_gap:gap,content_fingerprint:fp,immediate_requested:immediate})});
      if(result.metricool?.ok!==true)toast('核准已提交；發布移交未完成：'+(result.metricool?.error||'請核對回執'),true);
      else toast(result.metricool.message||(immediate?'立即發布已移交；尚待正式平台回執':'排程已移交；尚待正式平台確認'));
      document.querySelector('[data-refresh]')?.click();
    }catch(error){toast(error.message||String(error),true)}
    finally{delete button.dataset.xjwActionBusy;restoreAction(button);button.textContent=old}
  },true);
  // Keep AI evidence submission separate from human checklist attestations.
  async function openAiEvidence(button){
    const id=cardId(button),root=document.getElementById('modalRoot');
    if(!id||!root||maintenanceReadonly())return;
    root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-ai-close></div><div class="xjw-modal-card"><h2>提交16項 AI 審核證據</h2><p>僅接受已逐項看圖完成的證據。伺服器會重新核對目前圖文、圖片雜湊、原始回執與權限；提交證據不等於正式排程或發布。</p><label for="aiReviewEvidence">審核證據 JSON</label><textarea id="aiReviewEvidence" rows="16" style="width:100%;box-sizing:border-box;max-width:100%" spellcheck="false"></textarea><p id="aiReviewResult" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere"></p><div class="xjw-modal-footer"><button class="btn" type="button" data-ai-close>關閉</button><button class="btn primary" type="button" data-ai-submit>提交 AI 證據</button></div></div></div>`;
    root.querySelectorAll('[data-ai-close]').forEach(b=>b.addEventListener('click',()=>{root.innerHTML=''}));
    const contextBox=document.createElement('details');
    const contextTitle=document.createElement('summary');contextTitle.textContent='目前圖文版本與既有審核證據（唯讀）';
    const contextText=document.createElement('pre');contextText.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:35vh;overflow:auto';contextText.textContent='讀取既有證據中…';
    contextBox.append(contextTitle,contextText);root.querySelector('#aiReviewEvidence').before(contextBox);
    const historical=document.createElement('details');
    historical.innerHTML='<summary>人工歷史去重覆核</summary><p data-history-summary></p><a target="_blank" rel="noopener" href="https://github.com/TS15825868/xianjiawei-internal/blob/main/ops/receipts/20261111-firstparty-historical-media-recovery.json">歷史缺件查證紀錄</a><pre data-history-evidence style="white-space:pre-wrap;overflow-wrap:anywhere"></pre><form hidden><label>覆核結果 <select name="outcome"><option value="unresolved">仍缺證據</option><option value="possible_duplicate">發現可能重複</option><option value="evidence_added">已取得補充證據</option></select></label><label>已查證來源與涵蓋範圍 <textarea required minlength="8" maxlength="1800" name="scope"></textarea></label><label>具體發現與影響 <textarea required minlength="12" maxlength="2400" name="finding"></textarea></label><button type="submit" class="btn">保存人工覆核紀錄</button></form><p role="status"></p>';
    contextBox.after(historical);
    const historyForm=historical.querySelector('form');
    let historicalFingerprint='';
    historyForm.addEventListener('submit',async event=>{
      event.preventDefault();
      const save=historyForm.querySelector('button'),status=historical.querySelector('[role=status]');
      save.disabled=true;
      try{
        const fields=Object.fromEntries(new FormData(historyForm));
        const receipt=await api('/posts/'+encodeURIComponent(id)+'/historical-review',{method:'POST',body:JSON.stringify({...fields,content_fingerprint:historicalFingerprint})});
        status.textContent='人工覆核已保存並讀回 '+receipt.review_id+'。此紀錄不變更 AI 審核或發布狀態。';
        historyForm.reset();
      }catch(error){status.textContent=error.message||String(error)}
      finally{save.disabled=false}
    });
    // Never prefill PASS or submit an earlier version as a new review.
    api('/posts/'+encodeURIComponent(id)+'/ai-quality-review',{timeout:30000})
      .then(context=>{
        contextText.textContent=JSON.stringify(context,null,2);
        const review=context.historical_review;
        if(!review)return;
        historicalFingerprint=context.current.content_fingerprint;
        historical.querySelector('[data-history-summary]').textContent=(review.may_enter_human_review?'可進入人工核准：品牌擁有者已一次性授權接受歷史缺件風險；AI 歷史去重仍為 DEFER，尚未人工核准、排程或發布。請關閉本視窗，使用原有人工核准按鈕完成16項確認。\n':'歷史缺件授權尚未符合目前版本的人工核准準備條件。\n')+review.coverage_summary;
        historical.querySelector('[data-history-evidence]').textContent=JSON.stringify({'目前資料庫碰撞':review.known_post_collisions,'現版去重證據':review.version_bound_duplicate_evidence,'品牌擁有者缺件授權（非核准）':review.owner_gap_acceptance,'人工紀錄':review.human_notes},null,2);
        const archiveMessages={
          collision_blocked:'發現圖文重複或相似，須先處理，不可確認缺件。',
          suspected_collision:'已有疑似重複紀錄，須先查證，不可確認缺件。',
          archive_only:'現版品質檢查已完成，只有歷史素材缺件。品牌擁有者可另行確認此版本，仍不會核准、排程或發布。',
          owner_acknowledged:'已記錄本版缺件確認，去重仍為 DEFER。發布須另行正式核准。'
        };
        if(archiveMessages[review.archive_gap_state])historical.querySelector('[data-history-summary]').textContent=archiveMessages[review.archive_gap_state]+'\n'+review.coverage_summary;
        historyForm.hidden=!review.may_record;
        if(review.may_acknowledge_archive_gap){
          const acknowledge=document.createElement('button');
          acknowledge.type='button';
          acknowledge.className='btn';
          acknowledge.textContent='只確認本版歷史缺件';
          historyForm.after(acknowledge);
          acknowledge.addEventListener('click',async()=>{
            if(!confirm('確認這一版僅有歷史素材缺件，且目前沒有已知或疑似重複？此操作保留去重 DEFER，不核准、不排程、不發布。'))return;
            const status=historical.querySelector('[role=status]');
            acknowledge.disabled=true;
            try{
              const saved=await api('/posts/'+encodeURIComponent(id)+'/historical-review',{method:'POST',timeout:30000,body:JSON.stringify({acknowledge_archive_gap:true,content_fingerprint:historicalFingerprint,ai_review_id:review.archive_ai_review_id})});
              status.textContent='已保存本版缺件確認 '+saved.owner_gap_acceptance.id+'。去重仍為 DEFER，若要發布請另行核准。';
            }catch(error){status.textContent=error.message||String(error);acknowledge.disabled=false;}
          });
        }
        if(review.may_accept_owner_gap){
          const accept=document.createElement('button');
          accept.type='button';
          accept.className='btn';
          accept.textContent='記錄本版一次性品牌擁有者缺件授權';
          historyForm.after(accept);
          accept.addEventListener('click',async()=>{
            const status=historical.querySelector('[role=status]');
            accept.disabled=true;
            try{
              const saved=await api('/posts/'+encodeURIComponent(id)+'/historical-review',{method:'POST',timeout:30000,body:JSON.stringify({accept_owner_gap:true,content_fingerprint:historicalFingerprint})});
              status.textContent='已記錄本版缺件授權 '+saved.owner_gap_acceptance.id+'。請另行完成正式發布核准。';
            }catch(error){status.textContent=error.message||String(error);accept.disabled=false;}
          });
        }

      })
      .catch(error=>{contextText.textContent='既有證據讀取失敗：'+(error.message||String(error))});
    const submit=root.querySelector('[data-ai-submit]'),result=root.querySelector('#aiReviewResult');
    submit.addEventListener('click',async()=>{
      submit.disabled=true;result.textContent='正在驗證目前圖文及證據…';
      try{
        const proof=JSON.parse(root.querySelector('#aiReviewEvidence').value);
        if(proof.post_id!==id||proof.reviewer_type!=='AI')throw Error('證據必須屬於目前貼文，且 reviewer_type 必須是 AI');
        const response=await api('/posts/'+encodeURIComponent(id)+'/ai-quality-review',{method:'POST',body:JSON.stringify(proof),timeout:60000});
        result.textContent=JSON.stringify(response,null,2);
        // Preserve the receipt for inspection; refresh only the background list.
        document.querySelector('[data-refresh]')?.click();
      }catch(error){result.textContent=error.message||String(error)}
      finally{submit.disabled=false}
    });
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-ai-evidence]');
    if(!button||button.disabled)return;
    event.preventDefault();event.stopPropagation();openAiEvidence(button);
  });
  async function openOriginalReview(button){
    const id=cardId(button),root=document.getElementById('modalRoot');if(!id||!root||maintenanceReadonly())return;
    button.disabled=true;
    try{
      const context=await api('/posts/'+encodeURIComponent(id)+'/image-visual-review');
      const media=Array.isArray(context.media_set)?context.media_set:[];
      const previews=media.length?media.map((item,i)=>`<fieldset class="field full" data-original-media-row="${i}"><legend>第 ${i+1} / ${media.length} 張原圖</legend><img style="max-width:100%;max-height:60vh;object-fit:contain" src="${esc(item.url)}" alt="${esc(item.alt)}"><p>${esc(item.alt)}｜${item.width} × ${item.height}｜${Math.round(item.bytes/1024)} KB</p><label>已實際確認此張原圖與文案、角色、場景及隱私符合 <input type="checkbox" data-original-media-confirm></label><label>此張視覺證據（20–1000字）<textarea data-original-media-evidence rows="3" maxlength="1000"></textarea></label></fieldset>`).join(''):`<img style="max-width:100%;max-height:60vh;object-fit:contain" src="${esc(context.image_url)}" alt="${esc(context.image_alt)}">`;
      root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-original-close></div><div class="xjw-modal-card publishing-review-card"><h2>重新覆核原圖</h2><p>保留目前圖片網址。請實際比對正式參考圖並逐項填寫；通過只回待審核，不核准、不排程、不發布。</p><strong>${esc(context.title)}</strong><div class="publishing-review-copy">${esc(context.copy)}</div>${previews}<div class="publishing-review-checks">${CHECKS.map(([key,label,help])=>`<label><input type="checkbox" data-original-check="${key}">${esc(label)}：${esc(help)}</label>`).join('')}</div><label><input type="checkbox" data-original-match>文案與圖片一致</label><label>實際視覺證據（40–4000字）<textarea data-original-evidence rows="6" style="width:100%" maxlength="4000"></textarea></label><p data-original-result role="status"></p><div class="xjw-modal-footer"><button class="btn" data-original-close>關閉</button><button class="btn" data-original-defer>證據不足，待人工</button><button class="btn" data-original-reject>不合格，保留阻擋</button><button class="btn primary" data-original-pass>通過覆核，回待審核</button></div></div></div>`;
      root.querySelectorAll('[data-original-close]').forEach(b=>b.onclick=()=>{root.innerHTML=''});
      const save=async decision=>{
        const result=root.querySelector('[data-original-result]'),controls=[...root.querySelectorAll('[data-original-pass],[data-original-reject],[data-original-defer]')];controls.forEach(b=>b.disabled=true);
        try{
          const response=await api('/posts/'+encodeURIComponent(id)+'/image-visual-review',{method:'POST',body:JSON.stringify({decision,expected_fingerprint:context.expected_fingerprint,expected_updated_at:context.expected_updated_at,visual_evidence:root.querySelector('[data-original-evidence]').value,review_checklist:Object.fromEntries([...root.querySelectorAll('[data-original-check]')].map(b=>[b.dataset.originalCheck,b.checked])),copy_image_match:root.querySelector('[data-original-match]').checked,...(media.length?{media_visual_review:media.map((item,i)=>{const node=root.querySelector('[data-original-media-row="'+i+'"]');return{position:i,url:item.url,sha256:item.sha256,checked:node.querySelector('[data-original-media-confirm]').checked,visual_evidence:node.querySelector('[data-original-media-evidence]').value}})}:{})})});
          fullAuditCache={at:0,result:null};lastAuditSignature='';lastAuditAt=0;
          const audit=await auditIds([id]);(audit.items||[]).forEach(applyAudit);scheduleAudit(0);
          result.textContent=response.message+'。重新預檢：'+((audit.items||[])[0]?.ok?'通過；仍待正式審核':((audit.items||[])[0]?.errors||[]).join('；'));
          // Refresh the background cards/counts while preserving this audit receipt.
          document.querySelector('[data-refresh]')?.click();
        }catch(error){result.textContent=error.message||String(error);controls.forEach(b=>b.disabled=false)}
      };
      root.querySelector('[data-original-defer]').onclick=()=>save('defer');
      root.querySelector('[data-original-pass]').onclick=()=>save('pass');root.querySelector('[data-original-reject]').onclick=()=>save('reject');
    }catch(error){toast(error.message||String(error),true)}finally{button.disabled=false}
  }
  document.addEventListener('click',event=>{const button=event.target.closest('[data-original-review]');if(!button||button.disabled)return;event.preventDefault();openOriginalReview(button)});
  function openDeferralBatch(){
    const root=document.getElementById('modalRoot');if(!root||maintenanceReadonly())return;
    root.innerHTML=`<div class="xjw-modal"><div class="xjw-modal-bg" data-defer-close></div><div class="xjw-modal-card"><h2>批次記錄 defer 證據</h2><p>僅保存未確認事項；每篇仍由正式API驗證權限、16項證據及目前版本。不核准、不排程、不發布，任一失敗立即停止。</p><label for="aiDeferralBatch">批次 defer 證據 JSON</label><textarea id="aiDeferralBatch" rows="14" style="width:100%;box-sizing:border-box"></textarea><pre id="aiDeferralBatchResult" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:35vh;overflow:auto"></pre><div class="xjw-modal-footer"><button class="btn" data-defer-close>關閉</button><button class="btn primary" data-defer-submit>保存 defer 證據</button></div></div></div>`;
    root.querySelectorAll('[data-defer-close]').forEach(b=>b.onclick=()=>{if(!root.querySelector('[data-defer-submit]').disabled)root.innerHTML=''});
    const submit=root.querySelector('[data-defer-submit]'),result=root.querySelector('#aiDeferralBatchResult');
    submit.onclick=async()=>{
      submit.disabled=true;const receipts=[];
      try{
        const proofs=JSON.parse(root.querySelector('#aiDeferralBatch').value);
        if(!Array.isArray(proofs)||!proofs.length||proofs.length>60||new Set(proofs.map(p=>p.post_id)).size!==proofs.length||proofs.some(p=>p.requested_decision!=='defer'||p.reviewer_type!=='AI'||!p.post_id))throw Error('僅接受1–60篇不同ID的AI defer證據');
        for(const proof of proofs){
          const response=await api('/posts/'+encodeURIComponent(proof.post_id)+'/ai-quality-review',{method:'POST',body:JSON.stringify(proof),timeout:60000});
          if(response.ok!==true||response.decision!=='NEEDS_HUMAN_REVIEW'||!response.review_id)throw Error('未取得有效defer成功回執，已停止');
          receipts.push({post_id:proof.post_id,...response});result.textContent=JSON.stringify({completed:receipts.length,total:proofs.length,receipts},null,2);
        }
        document.querySelector('[data-refresh]')?.click();
      }catch(error){result.textContent=JSON.stringify({completed:receipts.length,receipts,error:error.message||String(error),stopped:true},null,2)}
      finally{submit.disabled=false}
    };
  }
  document.addEventListener('click',event=>{const button=event.target.closest('[data-ai-deferral-batch]');if(!button||button.disabled)return;event.preventDefault();openDeferralBatch()});
  function enhance(){
    const toolbar=document.querySelector('[data-refresh]')?.parentElement;
    if(toolbar&&!maintenanceReadonly()&&!toolbar.querySelector('[data-full-library-audit]')){
      const b=document.createElement('button');b.type='button';b.className='btn';b.dataset.fullLibraryAudit='1';b.textContent='全庫圖文完整檢查';toolbar.append(b);
      b.addEventListener('click',async()=>{if(b.disabled)return;b.disabled=true;b.textContent='全庫檢查中…';try{
        if(visibleAuditInFlight)await visibleAuditInFlight;
        const startSignature=signatureFor(getVisibleCards());const result=await fullAudit();if(startSignature!==signatureFor(getVisibleCards()))throw new Error("畫面清單已變更；全庫結果未確認為目前版本");auditSummary(result.problem_count,result.total);
      }catch(error){toast(error.message||String(error),true);const root=document.getElementById('readinessSummary');root?.querySelector('[data-content-audit-summary]')?.remove()}
      finally{b.disabled=false;b.textContent='全庫圖文完整檢查'}});
    }

    if(toolbar&&!maintenanceReadonly()&&!toolbar.querySelector('[data-ai-deferral-batch]')){const b=document.createElement('button');b.type='button';b.className='btn';b.dataset.aiDeferralBatch='1';b.textContent='批次記錄 defer 證據';toolbar.append(b)}
    if(!maintenanceReadonly())document.querySelectorAll('.publish-card[data-status="draft"],.publish-card[data-status="pending_review"]').forEach(card=>{
      if(card.dataset.externalPublishedHold==='1'||card.querySelector('[data-ai-evidence]'))return;
      const id=card.querySelector('[data-post-view]')?.dataset.postView,actions=card.querySelector('.xjw-actions');
      if(!id||!actions)return;
      const button=document.createElement('button');button.type='button';button.className='btn small';button.dataset.aiEvidence='1';button.dataset.id=id;button.textContent='提交 AI 審核證據';actions.append(button);
    });
    if(!maintenanceReadonly())document.querySelectorAll('.publish-card').forEach(card=>{
      if(!['draft', 'pending_review', 'approved'].includes(card.dataset.status)||card.dataset.externalPublishedHold==='1'||card.querySelector('[data-original-review]'))return;
      const id=card.querySelector('[data-post-view]')?.dataset.postView,actions=card.querySelector('.xjw-actions');if(!id||!actions)return;
      const button=document.createElement('button');button.type='button';button.className='btn small';button.dataset.originalReview='1';button.dataset.id=id;button.textContent='重新覆核原圖';actions.append(button);
    });
    document.querySelectorAll('.publish-card[data-status="draft"] [data-post-status="approved"]').forEach(button=>{
      button.dataset.postStatus='pending_review';delete button.dataset.reviewGateReady;button.textContent='交給AI審核';button.title='進入AI品質流程；草稿不能直接取得發布核准。';
    });
    document.querySelectorAll('.publish-card[data-status="pending_review"] [data-post-status="approved"]').forEach(button=>{
      if(button.dataset.reviewGateReady)return;button.dataset.reviewGateReady='1';button.textContent='另行發布核准';const title='此操作是獨立的正式發布授權；日常品質檢查由AI自動化任務負責。';if(button.dataset.contentAuditDisabled==='1')button.dataset.contentAuditOriginalTitle=title;else button.title=title;
    });
  }
  document.addEventListener('xjw-publishing-list-rendered',()=>{
    // Do not leave the previous scope visible during the debounce or an
    // outstanding audit request. Same-version rerenders retain their label.
    if(!isScopedSummaryCurrent())clearScopedAuditSummary();
    scheduleAudit(160);
  });
  new MutationObserver(enhance).observe(document.documentElement,{childList:true,subtree:true});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{enhance();scheduleAudit(300)},{once:true});else{enhance();scheduleAudit(300)}
  window.XJWPublishingReviewGate=Object.freeze({version:VERSION,checks:CHECKS.map(item=>item[0]),draftToPendingReview:true,directDraftApproval:false,semanticAudit:true,duplicateImageAudit:true,fullLibraryAudit:true,strictUniqueImagePerPost:true,isScopedSummaryCurrent});
})();
