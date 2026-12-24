import {productEqualityErrors} from './product-equality-policy.js';
import app from './publishing-only-entry.js';
import { productMatchErrors, duplicatePostErrors, fingerprint, validOriginalImageReview } from './publishing-review-gate-entry.js';
import { REGENERATION_ROLES } from './publishing-review-gate-entry.js';
import { imageHash } from './ai-quality-review.js';
import { classifyAiQualityFlow } from './ai-quality-flow.js';
import { publishedPlatformReceiptHold } from './external-published-receipt-holds.js';

const VERSION='2026-11-12-current-visual-evidence-v18';
const HEADERS={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','x-xianjiawei-content-audit':VERSION};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:HEADERS});
const clean=value=>String(value??'').trim();
const uniq=items=>[...new Set(items.filter(Boolean))];
const RISKY=Object.freeze(['治療','治癒','療效','改善疾病','預防疾病','保證功效','保證改善','藥到病除','關節','卡卡','疲勞','精神不濟','補氣','生津','膠原蛋白','鈣質']);
const BLOCKED_OLD_PUBLIC_NAMES=Object.freeze(['台興山產']);
// The current official catalog includes 柒玄茶・龜鹿調飲粉、龜鹿膠及龜鹿湯塊.
// Never reject their names as 'unfinished'; packaging, image and claim checks remain active.
const BLOCKED_UNFINISHED_PUBLIC_NAMES=Object.freeze([]);
// Confirmed, image-specific rejects. A genuinely new and correctly reviewed image path can replace any rejected one.
const KNOWN_BAD_VISUAL_FILENAMES=Object.freeze(['xjw-conv-chat-30-bare-jar.jpg','xjw-conv-chat-30-vs-180.jpg','xjw-conv-chat-drink-made-to-order.jpg','xjw-conv-chat-gao-storage.jpg','xjw-conv-chat-gao-vs-drink.jpg','xjw-conv-chat-glass-vs-pouch-storage.jpg','xjw-conv-chat-luerong-intro.jpg','xjw-conv-chat-photo-size.jpg','xjw-conv-chat-jiao-spec.jpg','xjw-conv-chat-tang-vs-jiao.jpg','xjw-conv-chat-tangkuai-spec.jpg','xjw-conv-cny-family-choice.jpg','xjw-conv-cny-gift-choice.jpg','xjw-conv-cny-pre-clean.jpg','xjw-conv-chat-gao-vs-drink-scene-v1.jpg','xjw-conv-chat-trial-first-scene-v1.jpg','xjw-conv-weather-cool-drink-audit-v1.jpg','xjw-conv-chat-receive-package.jpg','xjw-conv-chat-30-bare-jar-scene-v1.jpg','xjw-conv-chat-shop-organizing-scene-v5.jpg']);
// Retain the exact historical review holds until each image is reviewed/replaced.
// A blanket 2D-only rule was an assistant inference, not owner authority; preserve the official fixed mascot identity.
const REVIEW_REQUIRED_SCENES_20261017=Object.freeze(["xjw-drink180-ingredients.png","xjw-conv-chat-gao-vs-drink-scene-v1.jpg","xjw-conv-chat-opening-prep-audit-v1.jpg","xjw-conv-chat-quiet-work-audit-v1.jpg","xjw-conv-chat-receive-package.jpg","xjw-conv-chat-small-things-work-scene-v2.jpg","xjw-active-img-036.png","xjw-conv-chat-trial-first-scene-v1.jpg","xjw-conv-cny-childhood-now-scene-v1.jpg","xjw-conv-cny-family-choice-scene-v1.jpg","xjw-conv-weather-cool-drink-audit-v1.jpg","xjw-fest-2027-eve-welcome-home-scene-v1.jpg","xjw-fest-2027-lantern-riceballs-scene-v1.jpg","xjw-fest-2027-newyear-breakfast-scene-v1.jpg","xjw-fest-2027-spring-walk-scene-v1.jpg","xjw-conv-brand-third-generation-note-scene-v3.jpg","xjw-conv-care-before-home-message-scene-v3.jpg","xjw-conv-care-simple-checkin-scene-v3.jpg","xjw-conv-chat-30-bare-jar-scene-v1.jpg","xjw-conv-chat-30-vs-180-scene-v1.jpg","xjw-conv-chat-ask-boss-topic-audit-v1.jpg","xjw-conv-chat-brand-not-only-product.jpg","xjw-active-img-004.png","xjw-conv-chat-craft-years-scene-v3.jpg","xjw-conv-chat-customer-first-question-audit-v1.jpg","xjw-conv-chat-dayoff-cook-scene-v2.jpg","xjw-conv-chat-deer-turtle-soup-choice-scene-v2.jpg","xjw-conv-chat-drink-made-to-order-scene-v2.jpg","xjw-conv-chat-elder-kitchen-habit-scene-v4.jpg","xjw-conv-chat-family-old-object.jpg","xjw-conv-chat-fixed-storage-audit-v1.jpg","xjw-conv-chat-glass-vs-pouch-storage-scene-v1.jpg","xjw-active-img-017.png","xjw-conv-chat-last-bowl.jpg","xjw-conv-chat-luerong-intro-audit-v1.jpg","xjw-conv-chat-no-standard-answer-scene-v1.jpg","xjw-conv-chat-old-methods-audit-v1.jpg","xjw-conv-chat-pantry-memory-scene-v1.jpg","xjw-conv-chat-photo-size-scene-v1.jpg","xjw-conv-chat-picture-or-text-audit-v1.jpg","xjw-conv-chat-recipe-or-feel.jpg","xjw-conv-chat-shop-organizing-scene-v5.jpg","xjw-conv-chat-simple-soup-scene-v2.jpg","xjw-conv-chat-soup-day-scene-v1.jpg","xjw-conv-chat-traditional-image-scene-v1.jpg","xjw-active-img-039.jpg","xjw-conv-cny-first-soup-audit-v1.jpg","xjw-conv-cny-fridge-clean-scene-v1.jpg","xjw-conv-cny-gift-choice-audit-v1.jpg","xjw-conv-cny-last-day-reset-audit-v1.jpg","xjw-conv-cny-must-have-dish-scene-v1.jpg","xjw-conv-cny-pre-clean-audit-v1.jpg","xjw-conv-cny-reopen-scene-v1.jpg","xjw-conv-live-hongludi-outing-20260929-scene-v1.jpg","xjw-conv-new-year-open-door-audit-v1.jpg","xjw-conv-new-year-slow-start-audit-v1.jpg","xjw-conv-new-year-warm-cup-share-scene-v1.jpg","xjw-active-img-042.jpg","xjw-conv-weather-rain-chat-audit-v1.jpg","xjw-conv-year-end-clean-audit-v1.jpg","xjw-conv-year-end-keep-habit-audit-v1.jpg","xjw-conv-year-end-small-win-audit-v1.jpg"]);
const LIFESTYLE_CONTEXT_TERMS=Object.freeze([
  '在家','居家','外出','通勤','工作空檔','工作','上班','早上','上午','下午','雨天','下雨','換季','早晚溫差','溫差',
  '悶熱','炎熱','夏天','冬天','春天','秋天','溫熱飲用','溫熱','熱水','家常料理','料理','燉湯','餐桌','保存整理','保存','冷藏','收納',
  'LINE 諮詢','LINE諮詢','諮詢','試喝前','試喝後','試喝','隨身','出門','餐前','餐後','週末','傍晚','清晨'
]);
const LIFESTYLE_CATEGORY_TERMS=Object.freeze(['生活情境','生活提醒','氣候','天氣','節氣','換季']);

function publicText(row){return [row?.title,row?.headline,row?.copy,row?.category].filter(Boolean).join(' ')}
function publicVisibleText(row){return [row?.title,row?.headline,row?.copy,row?.category,row?.image_alt].filter(Boolean).join(' ')}
function imageText(row){return [row?.image_url,row?.image_alt,row?.image_source].filter(Boolean).join(' ')}
function normalizedImageUrl(value=''){return clean(value).split('#')[0].split('?')[0].toLowerCase()}
function hasAny(value,terms){const s=String(value||'').toLowerCase();return terms.some(term=>s.includes(String(term).toLowerCase()))}
function isFixedReusableImage(url=''){
  const value=normalizedImageUrl(url);
  return /\/images\/trial\//.test(value)||/\/images\/customer-display-v20260812\//.test(value)||/\/images\/dm-final\//.test(value)||/\/images\/brand\/approved-v405\/product-/.test(value);
}
function isVisuallyIncompleteSvg(url=''){
  const value=normalizedImageUrl(url);
  return /(?:\/images\/posts\/current-v20260815\/|\/images\/publishing\/generated-v20260815\/)[^/]+\.svg$/.test(value);
}
function isKnownBadMascotVisual(row){
  const value=imageText(row).toLowerCase();
  return /smallboss-v20260815|mascot-collage|wrong-mascot|identity-mismatch|overly-3d|photoreal-mascot|融合夥伴|拼湊小老闆|角色錯版|寫實小老闆|過度3d/.test(value);
}
function hasApprovedMascotIdentityAuthority(row){
  const value=imageText(row).toLowerCase();
  return /rebuild-v20260816|approved[-_ ]?(?:2d|3d|mascot)|user-approved-20260816|identity-approved|小老闆本人|\/images\/brand\/approved-v405\//.test(value);
}
// Backward-compatible aliases for older validators. They now represent identity approval, not a 2D-only rule.
function isLegacyMascotVisual(row){return isKnownBadMascotVisual(row)}
function hasApproved2DMascotAuthority(row){return hasApprovedMascotIdentityAuthority(row)}
function isOverviewImage(row){return hasAny(imageText(row),['products-all','all-products','產品總覽','六項正式產品','六產品','全系列比較','全品項'])}
function isOverviewCopy(row){return hasAny([row?.title,row?.headline,row?.category].join(' '),['產品總覽','系列介紹','六項產品','全系列介紹','一次認識'])}
function productErrors(row){
  const errors=productMatchErrors(row);
  if(isOverviewImage(row)&&isOverviewCopy(row))return errors.filter(error=>!String(error).startsWith('文案提到「'));
  return errors;
}
function repeatedBrandInsideField(row){return [row?.title,row?.headline,row?.copy,row?.image_alt].filter(Boolean).some(value=>/仙加味\s*仙加味/.test(String(value)))}
function isHotWeatherTopic(row){return hasAny([row?.title,row?.headline,row?.category].join(' '),['天氣悶熱','天氣炎熱','炎熱天氣','悶熱天氣','高溫天氣','炎熱外出','悶熱外出'])}
function isRainTopic(row){return hasAny([row?.title,row?.headline,row?.category].join(' '),['下雨天','雨天','下雨','雨勢'])}
function isTemperatureTopic(row){return hasAny([row?.title,row?.headline,row?.category].join(' '),['早晚溫差','溫差提醒','換季','薄外套'])}
function isStorageTopic(row){return hasAny(row?.title,['保存方式','保存提醒','保存要','開封前後','開封後','保存重點','怎麼保存'])||['保存','保存方式','保存提醒'].includes(clean(row?.category))}
function isWarmTopic(row){return hasAny([row?.title,row?.category].join(' '),['溫熱飲用','想喝溫一點','溫熱後飲用','溫熱方式','溫飲'])}
function isLifestylePost(row){
  const category=clean(row?.category),subject=[row?.title,row?.headline,row?.category].filter(Boolean).join(' ');
  return hasAny(category,LIFESTYLE_CATEGORY_TERMS)||hasAny(subject,LIFESTYLE_CONTEXT_TERMS);
}
function lifestyleRuleErrors(row){
  if(!isLifestylePost(row))return[];
  const text=publicText(row),errors=[];
  if(!hasAny(text,LIFESTYLE_CONTEXT_TERMS))errors.push('生活情境文缺少明確場景；請補上在家、外出、工作空檔、時段、天氣、料理、保存、諮詢或其他可辨識的實際生活情境');
  return errors;
}

function semanticErrors(row,liveRows=[],originalReviewed=false,currentVisualReviewed=false){
  const text=publicText(row),visible=publicVisibleText(row),image=imageText(row),errors=productEqualityErrors(row);
  const imageUrl=normalizedImageUrl(row?.image_url);
  const imageFilename=imageUrl.split('/').pop();
  if(!originalReviewed&&KNOWN_BAD_VISUAL_FILENAMES.includes(imageFilename))errors.push('此圖已人工實際視覺覆核為產品包裝不符、過度3D角色、拼貼、非完整生活情境或畫面問題；必須依正式小老闆與原廠產品實拍重製，重新回待審核。');
  if(!originalReviewed&&!currentVisualReviewed&&REVIEW_REQUIRED_SCENES_20261017.includes(imageFilename))errors.push('此圖保留2026/10/17視覺待覆核紀錄：須依使用者正式參考確認固定Q版小男孩、服裝、印章及夥伴身分，避免廉價玩具感、拼貼或造型改變；不得僅因立體光影就要求改成2D。若需換圖，使用正式角色參考及產品實拍，重新回待審核。');
  if(row?.id==='XJW-CONV-chat-brand-not-only-product' && imageUrl.endsWith('/2026-09-22/xjw-active-img-003.png'))errors.push('此圖片與另一篇使用相同Git實體圖片，禁止一圖多文，需重製專屬情境。');
  if(clean(row?.image_quality_status)==='needs_review')errors.push('圖片證據不足，待人工確認；不是確定不合格，禁止核准、排程或發布。');
  if(['rejected','needs_regeneration','needs_rework','low','missing'].includes(clean(row?.image_quality_status).toLowerCase()))errors.push('目前圖片尚未通過正式視覺驗收，禁止核准、排程或發布。');

  const risky=RISKY.find(term=>text.includes(term));
  if(risky)errors.push(`公開文案含不適合食品廣告的字詞「${risky}」`);
  const blockedOld=BLOCKED_OLD_PUBLIC_NAMES.find(term=>visible.includes(term));
  if(blockedOld)errors.push(`公開內容不得顯示舊名稱「${blockedOld}」`);
  const blockedUnfinished=BLOCKED_UNFINISHED_PUBLIC_NAMES.find(term=>visible.includes(term));
  if(blockedUnfinished)errors.push(`「${blockedUnfinished}」尚未完成，目前不得進公開貼文、圖片或發布流程`);
  if(repeatedBrandInsideField(row))errors.push('顧客可見單一欄位出現重複品牌字樣「仙加味仙加味」');
  errors.push(...lifestyleRuleErrors(row));

  if(isVisuallyIncompleteSvg(imageUrl)){
    errors.push('目前圖片屬於已確認在貼文中心實際顯示不完整的SVG合成圖；可能出現空白產品框、加號、只有文字或情境不足，不能進待審核／核准／排程／發布，需改用完整情境圖或正式產品圖');
  }
  if(isKnownBadMascotVisual(row))errors.push('目前圖片被標記為已知拼湊／錯版小老闆素材；小老闆須維持正式參考的固定Q版辨識、不得有廉價3D玩具感、寫實、拼湊或融合小鹿和烏龜，不得變成不同小孩或拼湊角色');

  if(imageUrl){
    const duplicated=liveRows.filter(other=>other.id!==row.id&&normalizedImageUrl(other.image_url)===imageUrl);
    if(duplicated.length)errors.push(`目前主圖與 ${duplicated.slice(0,3).map(other=>`「${clean(other.title)||other.id}」`).join('、')} 重複使用；每篇貼文都要改成符合該篇文案的專屬圖片`);
  }

  if(isOverviewImage(row)&&!isOverviewCopy(row))errors.push('目前使用「全系列／產品總覽」圖片，但本篇不是產品總覽主題；不能以同一張全系列圖代替比較、規格、使用方式或生活情境圖');
  if(hasAny(image,['brand-story'])&&!hasAny([row?.title,row?.category].join(' '),['品牌故事','萬華','四代','傳承']))errors.push('目前使用品牌故事圖，但本篇主題不是品牌傳承／萬華故事；需改成對應工序或內容情境圖');
  if(hasAny(image,['guide-how-to-use'])&&!hasAny([row?.title,row?.headline,row?.category].join(' '),['使用方式','怎麼使用','使用','熬製','火候','工序','傳統工藝']))errors.push('目前使用「怎麼使用／工序」情境圖，但本篇主題不是使用方式或工序；需改成對應本篇情境');
  if(hasAny(image,['faq.webp','faq情境'])&&!hasAny([row?.title,row?.headline,row?.category].join(' '),['faq','常見問題','問答']))errors.push('目前使用FAQ情境圖，但本篇不是FAQ主題；需改成對應本篇內容的圖片');
  if(hasAny(image,['recipes.webp','料理情境'])&&!hasAny([row?.title,row?.headline,row?.category].join(' '),['料理','燉湯','雞湯','排骨湯']))errors.push('目前使用料理圖，但本篇不是料理主題');

  if(isRainTopic(row)&&!hasAny(image,['rain','雨天','下雨','雨景','雨']))errors.push('文案主題是下雨／雨天情境，但圖片資訊沒有對應雨天場景');
  if(isHotWeatherTopic(row)&&!hasAny(image,['hot-weather','hydration','悶熱','炎熱','夏天','補水','水壺']))errors.push('文案主題是炎熱／悶熱天氣，但圖片資訊沒有對應炎熱、外出或補水情境');
  if(isTemperatureTopic(row)&&!hasAny(image,['temperature-coat','溫差','換季','外套']))errors.push('文案主題是早晚溫差／換季情境，但圖片資訊沒有對應薄外套或溫差場景');

  const seasons=[['春天',['spring','春天','春季','春日']],['夏天',['summer','夏天','夏季','夏日']],['秋天',['autumn','fall','秋天','秋季','秋日']],['冬天',['winter','冬天','冬季','冬日']]].filter(([label])=>text.includes(label));
  if(seasons.length>1){if(!hasAny(image,['four-seasons','四季','春夏秋冬']))errors.push('文案同時描述多個季節，但圖片不是清楚的四季／多季節情境');}
  else if(seasons.length===1&&!hasAny(image,seasons[0][1]))errors.push(`文案指定「${seasons[0][0]}」，但圖片資訊沒有對應季節`);

  if(isStorageTopic(row)&&!hasAny(image,['storage','保存','冷藏','密封','冰箱','收納']))errors.push('本篇主題是保存方式，但圖片資訊沒有對應保存／冷藏／密封情境');
  if(hasAny([row?.title,row?.category].join(' '),['料理搭配','日常料理','燉湯','家庭料理'])&&!hasAny(image,['recipe','recipes','soup','料理','燉湯','雞湯','排骨湯','廚房','cooking']))errors.push('本篇主題是料理／燉湯，但圖片資訊沒有對應料理場景');
  if(isWarmTopic(row)&&!hasAny(image,['warm','溫熱','熱水','guide-how-to-use','combo','drink']))errors.push('文案主題是溫熱飲用，但圖片資訊沒有對應溫熱／熱水情境');
  if(clean(row?.category)==='生活情境'&&hasAny([row?.title,row?.headline,row?.copy].join(' '),['外出','工作空檔'])&&!hasAny(image,['outside','outdoor','work','外出','工作','通勤','隨身','home']))errors.push('本篇強調外出／工作空檔，但圖片資訊沒有對應外出、工作或居家工作場景');

  return uniq(errors);
}

async function authorize(request,env,ctx){
  const url=new URL('/api/me',request.url);
  return app.fetch(new Request(url,{method:'GET',headers:request.headers}),env,ctx);
}
async function postRow(env,id){return env?.DB?.prepare('SELECT * FROM social_posts WHERE id=? LIMIT 1').bind(id).first()}
async function liveRows(env){
  if(!env?.DB)return[];
  const result=await env.DB.prepare("SELECT * FROM social_posts WHERE status<>'archived'").all();
  return result.results||[];
}
async function hasCurrentVisualReview(env,row){
  const filename=normalizedImageUrl(row.image_url).split('/').pop();
  if(!REVIEW_REQUIRED_SCENES_20261017.includes(filename)||KNOWN_BAD_VISUAL_FILENAMES.includes(filename))return false;
  if(!['clear','passed'].includes(clean(row.image_quality_status)))return false;
  try{
    const review=await env.DB.prepare(`SELECT content_fingerprint,image_url,image_sha256,evidence_json
    FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC LIMIT 1`).bind(row.id).first();
    if(!review||review.image_url!==row.image_url||review.content_fingerprint!==await fingerprint(row))return false;
    const evidence=JSON.parse(review.evidence_json);
    const observation=evidence.current_image_visual_observation;
    if(observation?.request!=='ops/request-20261112-49-visual-evidence-write.json'||
      !clean(observation.observation)||!review.image_sha256||observation.sha256!==review.image_sha256||
      !['brand','product','scene_environment','action','mascot_companions','physical_scale']
        .every(key=>evidence.checks?.[key]?.result==='PASS'))return false;
    return await imageHash(row.image_url,env)===review.image_sha256;
  }catch{return false;}
}
async function auditOne(env,row,rows,history=null,visualLogs=null){
  if(!row)return{ok:false,errors:['找不到貼文']};
  const receiptHold=publishedPlatformReceiptHold(row);
  const originalReviewed=await validOriginalImageReview(env,row,visualLogs);
  const errors=[...(receiptHold?[receiptHold.reason]:[]),...productErrors(row),...await duplicatePostErrors(env,row,history),...semanticErrors(row,rows,originalReviewed,!originalReviewed&&await hasCurrentVisualReview(env,row))];
  const unique=uniq(errors);
  return{ok:unique.length===0,errors:unique,publication_reconciliation_required:Boolean(receiptHold),recommended_action:receiptHold?'先核對已發布平台回執，禁止再次發布':unique.length?'修正文案或更換／重新生成符合情境的圖片':'進行16項人工圖文審核'};
}
async function batchAudit(request,env,ctx){
  const authorization=await authorize(request,env,ctx);if(!authorization.ok)return authorization;
  // Read the full history once per request, including archived copy for deduplication.
  // Keep archived rows out of active image/scene checks and the all=1 response.
  const historyResult=await env.DB.prepare('SELECT id,title,copy,status,image_url,image_source FROM social_posts').all();
  const history=historyResult.results||[],rows=history.filter(row=>clean(row.status)!=='archived');
  const url=new URL(request.url),all=url.searchParams.get('all')==='1';
  const offset=Math.max(0,Number.parseInt(url.searchParams.get('offset')||'0',10)||0),limit=Math.min(8,Math.max(1,Number.parseInt(url.searchParams.get('limit')||'4',10)||4));
  const ids=all?rows.map(row=>row.id).sort().slice(offset,url.searchParams.has('limit')?offset+limit:undefined):(url.searchParams.get('ids')||'').split(',').map(decodeURIComponent).map(clean).filter(Boolean).slice(0,8);
  if(!ids.length)return json({version:VERSION,items:[],total:0,scope:all?'all':'selected'});
  const items=[];
  const selected=await env.DB.prepare(`SELECT * FROM social_posts WHERE id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all();
  const byId=new Map((selected.results||[]).map(row=>[row.id,row]));
  // One batched evidence read; avoid a D1 request per reviewed image.
  const visualResult=await env.DB.prepare(`SELECT a.entity_id,a.actor_email,a.after_json FROM audit_logs a WHERE a.rowid IN (SELECT MAX(rowid) FROM audit_logs WHERE action='圖片原網址重新視覺覆核' AND entity_id IN (${ids.map(()=>'?').join(',')}) GROUP BY entity_id)`).bind(...ids).all();
  const visualById=new Map();for(const log of visualResult.results||[])if(!visualById.has(log.entity_id))visualById.set(log.entity_id,[log]);
  // Quality state is separate from the publication gate. Read only current-version evidence.
  const reviewById=new Map(),gapById=new Map();
  try{
    const placeholders=ids.map(()=>'?').join(',');
    const [reviewRows,gapRows]=await Promise.all([
      env.DB.prepare(`SELECT * FROM (SELECT q.*,ROW_NUMBER() OVER(PARTITION BY post_id ORDER BY reviewed_at DESC,rowid DESC) AS rn FROM social_post_quality_reviews q WHERE post_id IN (${placeholders})) WHERE rn=1`).bind(...ids).all(),
      env.DB.prepare(`SELECT entity_id,after_json FROM audit_logs WHERE action='歷史缺件授權覆核' AND entity_id IN (${placeholders})`).bind(...ids).all()
    ]);
    for(const r of reviewRows.results||[])reviewById.set(r.post_id,r);
    for(const n of gapRows.results||[]){if(!gapById.has(n.entity_id))gapById.set(n.entity_id,[]);gapById.get(n.entity_id).push(n);}
  }catch{/* fail closed: no evidence means AI must obtain evidence, not a quality pass */}
  items.push(...await Promise.all(ids.map(async id=>{
    const row=byId.get(id)||await postRow(env,id);
    const result=await auditOne(env,row,rows,history,visualById.get(id)||[]);
    const flow=classifyAiQualityFlow(row,reviewById.get(id),gapById.get(id)||[],row?await fingerprint(row):'',result.ok);
    return {id,...result,post_updated_at:row?.updated_at||null,post_status:row?.status||null,quality_flow:flow,recommended_action:result.ok&&row&&['draft','pending_review','approved'].includes(row.status)?flow.reason:result.recommended_action};
  })));
  return json({version:VERSION,total:items.length,problem_count:items.filter(item=>!item.ok).length,scope:all?'all':'selected',offset:all?offset:0,next_offset:all&&offset+ids.length<rows.length?offset+ids.length:null,library_total:rows.length,items});
}
async function readBody(request){try{return await request.clone().json()}catch{return{}}}
async function enforceBeforeWrite(request,env,ctx,id){
  const authorization=await authorize(request,env,ctx);if(!authorization.ok)return authorization;
  // Check write authority before loading the target or scanning the post library.
  const profile=await authorization.json().catch(()=>null);
  if(!REGENERATION_ROLES.has(clean(profile?.role)))return json({error:'沒有貼文審核或發布權限'},403);
  const row=await postRow(env,id);if(!row)return json({error:'找不到貼文'},404);
  const result=await auditOne(env,row,await liveRows(env));
  if(!result.ok)return json({error:'圖文完整檢查未通過，不能送審／核准／排程／發布',details:result.errors,content_audit_version:VERSION},409);
  return null;
}

export default{
  async fetch(request,env,ctx){
    const url=new URL(request.url),path=url.pathname;
    if(request.method==='GET'&&path==='/api/posts/content-audit')return batchAudit(request,env,ctx);
    const statusMatch=path.match(/^\/api\/posts\/([^/]+)\/status$/),publishMatch=path.match(/^\/api\/posts\/([^/]+)\/publish-now$/);
    if(statusMatch&&request.method==='POST'){
      const body=await readBody(request);
      if(['pending_review','approved','scheduled','published'].includes(clean(body?.status))){const blocked=await enforceBeforeWrite(request,env,ctx,decodeURIComponent(statusMatch[1]));if(blocked)return blocked;}
    }
    if(publishMatch&&request.method==='POST'){const blocked=await enforceBeforeWrite(request,env,ctx,decodeURIComponent(publishMatch[1]));if(blocked)return blocked;}
    const response=await app.fetch(request,env,ctx);
    if(request.method==='GET'&&['/healthz','/healthz/core'].includes(path)){
      try{return json({...await response.clone().json(),contentImageAuditVersion:VERSION,duplicateImageHardGate:true,seasonWeatherContextAudit:true,semanticImageMatchHardGate:true,topicIntentAware:true,visualRenderIntegrityHardGate:true,unsafePostingSvgBlocked:true,fullLibraryAudit:true,strictUniqueImagePerPost:true,lifestyleSceneRequired:true,lifestyleBrandOrProductLinkRequired:false,conversationalKnowledgeAllowed:true,mixedContentPolicy:true,unfinishedQixuanPublicBlocked:false,mascotIdentityConsistencyRequired:true,mascot2DAllowed:true,mascot3DAllowed:true,mascotStyleFlexible:false,mascotOfficialReferenceRequired:true,realPersonReferencePrivate:true,blockedOldPublicName:true},response.status)}catch{return response}
    }
    return response;
  },
  async scheduled(controller,env,ctx){if(typeof app.scheduled==='function')return app.scheduled(controller,env,ctx)}
};

export {VERSION,normalizedImageUrl,isFixedReusableImage,isVisuallyIncompleteSvg,isKnownBadMascotVisual,hasApprovedMascotIdentityAuthority,isLegacyMascotVisual,hasApproved2DMascotAuthority,isLifestylePost,lifestyleRuleErrors,semanticErrors,auditOne,isHotWeatherTopic,isRainTopic,isTemperatureTopic,isStorageTopic,isWarmTopic};