(()=>{
'use strict';
const VERSION='20261021-current-product-media-v4';
const SITE='https://ts15825868.github.io/xianjiawei';
const url=path=>`${SITE}${path}?v=${VERSION}`;
const product=(id,path,keywords,alt,extra={})=>Object.freeze({id,keywords,public_url:url(path),binary_ready:true,approved:true,source:'current-user-approved-product-display-20260814',role:'official-product-image',alt,...extra});
const dm=(id,productId,path,keywords,alt,extra={})=>Object.freeze({id,productId,keywords,public_url:url(path),binary_ready:true,approved:true,source:'current-approved-detailed-dm-20260814',role:'detailed-dm',alt,...extra});
const CONFIG=Object.freeze({
  runtime:`formal-media-policy-${VERSION}`,
  approvalBatch:VERSION,
  productAuthority:'current-approved-customer-display-with-products-v3-identity-reference-only',
  displayPolicy:'一般產品貼文固定使用目前核准的顧客正式產品圖；只有明確DM／詳細DM意圖才使用獨立詳細DM；試喝貼文固定使用20260814最新核准小老闆試喝海報。三種角色不可互相誤代；products-v3只作實物身份、包裝與比例校正，不直接當目前一般貼文主圖。',
  productSpecs:Object.freeze({
    guiluGao:'100g／罐',
    guiluDrink30:'30cc／罐（小玻璃罐、裸罐、無貼紙、金色蓋）',
    guiluDrink180:'180cc／包（鋁袋）',
    guiluTangkuai:'75g／盒｜8塊裝',
    guiluTangkuaiDetail:'每塊約9.375g（僅詳細資料；不放產品圖／DM主規格）',
    guiluJiao:'600g （1斤）／盒｜32塊裝',
    guiluJiaoDetail:'每塊約18.75 g（僅詳細資料；不放產品圖／DM主規格）',
    luerongFen:'75g／罐'
  }),
  trialMedia:Object.freeze({
    id:'trial',keywords:['試喝','3罐免費','試喝組','先試喝'],
    public_url:url('/images/trial/trial-poster-small-boss-official-v20260814.jpg'),
    binary_ready:true,approved:true,source:'current-user-approved-small-boss-trial-poster-20260814',role:'fixed-full-trial-master-only',
    alt:'仙加味龜鹿飲試喝組｜先試喝，再決定｜小老闆正式試喝主圖',
    validation:'do-not-regenerate-do-not-use-retired-trial'
  }),
  formalProductMedia:Object.freeze([
    product('guilu-gao','/images/catalog-owner-final-v20261017/guilu-gao-main.webp',['龜鹿膏'],'仙加味龜鹿膏100g正式外盒實物圖'),
    product('guilu-drink-30','/images/catalog-owner-final-v20261017/guilu-drink-30-main.webp',['龜鹿飲30cc','30cc','小玻璃罐'],'仙加味龜鹿飲30cc小玻璃裸罐實物圖'),
    product('guilu-drink-180','/images/catalog-owner-final-v20261017/guilu-drink-180-main.webp',['龜鹿飲180cc','180cc','鋁袋'],'仙加味龜鹿飲180cc鋁袋實物圖'),
    product('luerong-fen','/images/catalog-clean-studio-v20261016-v5/luerong-fen-closed-detail.webp',['鹿茸粉'],'仙加味鹿茸粉75g完整閉罐實物圖',{public_url:SITE+'/images/catalog-clean-studio-v20261016-v5/luerong-fen-closed-detail.webp',source:'current-label-verified-official-gallery-20261021',validation:'current-label-matched-complete-closed-package',sha256:'f507493dab13b6936d9de47f789d201033bf984747e9683de58bc68f9067d634',width:1122,height:1402,bytes:69636})
  ]),
  formalDmMedia:Object.freeze([
    dm('guilu-gao-dm','guilu-gao','/images/dm-final/01_guilu-gao-100g-dm.jpg',['龜鹿膏'],'仙加味龜鹿膏100g詳細DM',{validation:'retired-invalid-webp-must-not-be-used'}),
    dm('guilu-drink-30-dm','guilu-drink-30','/images/dm-final/02_guilu-drink-30cc-dm-official-v20260814.jpg',['龜鹿飲30cc','30cc','小玻璃罐'],'仙加味龜鹿飲30cc／罐（小玻璃罐）目前正式詳細DM',{validation:'exact-user-approved-1122x1402-no-bottle-wording'}),
    dm('guilu-drink-180-dm','guilu-drink-180','/images/dm-final/03_guilu-drink-180cc-dm.jpg',['龜鹿飲180cc','180cc','鋁袋'],'仙加味龜鹿飲180cc鋁袋詳細DM'),
    dm('guilu-tangkuai-dm','guilu-tangkuai','/images/dm-final/05_guilu-tangkuai-75g-dm.jpg',['龜鹿湯塊','湯塊75g','湯塊'],'仙加味龜鹿湯塊75g／盒｜8塊裝詳細DM',{validation:'no-piece-weight-on-main-spec'}),
    dm('guilu-jiao-dm','guilu-jiao','/images/dm-final/06_guilu-jiao-600g-dm.jpg',['龜鹿膠','600g','1斤','32塊'],'仙加味龜鹿膠600g （1斤）／盒｜32塊裝詳細DM',{validation:'no-piece-weight-on-main-spec'}),
    dm('luerong-fen-dm','luerong-fen','/images/dm-final/04_luerong-fen-75g-dm.jpg',['鹿茸粉','鹿茸','75g'],'仙加味鹿茸粉75g詳細DM')
  ]),
  latestZipCatalog:'/data/latest-user-post-zip.json',
  imageSourcePriority:Object.freeze(['trial_media','formal_dm_media_when_explicit_dm_intent','formal_product_media','user_zip_approved','approved_existing','regenerate_if_missing']),
  regeneration:Object.freeze({invalidateApproval:true,invalidateSchedule:true,returnStatus:'pending_review',autoApprove:false,autoSchedule:false,autoPublish:false,reviewItems:16,actualProductReference:'products-v3-identity-and-scale-reference-only',customerProductImageReference:'customer-display-v20260812'}),
  hardReject:Object.freeze([
    'products-v2','products-v4-final-as-customer-main','ai-redrawn-wrong-product','wrong-30cc-container','wrong-180cc-package','collage','cropped-character','stretched-product','copy-image-mismatch','dm-copy-conflict','piece-weight-on-main-image','invalid-image-binary','guilu-gao-100g.webp','/trial.webp','trial-clean-v4.svg','trial-small-boss.webp','trial-small-boss.png','mascot-primary-v20260818.jpg','/images/dm-approved-v20260810/guilu-drink-30cc.webp'
  ])
});
const normalize=s=>String(s||'').toLowerCase();
// These products are currently valid. What is unverified is old media authority,
// not the product names. Never let legacy media silently become a new product image.
const CURRENT_PHOTO_GATED_IDS=new Set(['guilu-jiao','guilu-tangkuai','qixuan-tea']);
const currentProductCopy=copy=>/龜鹿膠|龜鹿湯塊|柒玄茶|guilu-jiao|guilu-tangkuai|qixuan-tea/i.test(String(copy||''));
const needsCurrentPhotoAuthority=c=>(
  CURRENT_PHOTO_GATED_IDS.has(String(c?.productId||c?.id||'').toLowerCase())||
  /(?:guilu-jiao|guilu-tangkuai|qixuan-tea)(?:[./_-]|$)/i.test(String(c?.id||'')+' '+String(c?.public_url||'')+' '+String(c?.source_file||''))
 )&&(c?.currentProductAuthorityVerified!==true||c?.originalPhotoPixelsVerified!==true);
// The previous jar photo remains in the website/archive; only prevent this exact URL from being recommended for a new edit.
const supersededLuerongRecommendation=c=>{try{const u=new URL(String(c?.public_url||''));return u.origin==='https://ts15825868.github.io'&&u.pathname==='/xianjiawei/images/catalog-owner-final-v20261017/luerong-fen-main.webp';}catch{return false;}};
const rejected=c=>supersededLuerongRecommendation(c)||needsCurrentPhotoAuthority(c)||c?.rejected===true||c?.status==='rejected'||c?.product_redrawn===true||c?.status==='not_zip_authority'||/guilu-gao-100g\.webp|\/trial\.webp|trial-clean-v4\.svg|trial-small-boss\.(?:webp|png)|mascot-primary-v20260818\.jpg|\/images\/dm-approved-v20260810\/guilu-drink-30cc\.webp/i.test(String(c?.public_url||''));
const publishable=c=>c?.binary_ready===true&&/^https?:\/\//.test(String(c?.public_url||''))&&!rejected(c);
const semanticScore=(copy,candidate)=>{const text=normalize(copy),c=candidate||{};let score=0;for(const keyword of Array.isArray(c.keywords)?c.keywords:[]){if(keyword&&text.includes(normalize(keyword)))score+=12;}const scene=normalize(c.scene||c.title||c.alt||c.id||'');for(const token of text.split(/[\s，。！？、；：,.!?;:]+/).filter(x=>x.length>=2)){if(scene.includes(token))score+=2;}return score;};
const scoreCandidate=(copy,candidate)=>{const c=candidate||{};if(rejected(c))return-Infinity;const semantic=semanticScore(copy,c);if(semantic<=0)return-Infinity;let priority=0;const source=normalize(c.source||c.origin||c.source_file||'');if(source.includes('trial-poster-20260814'))priority+=360;else if(source.includes('current-approved-detailed-dm'))priority+=300;else if(source.includes('current-user-approved-product-display')||source==='current-label-verified-official-gallery-20261021')priority+=280;else if(source.includes('formal-media'))priority+=240;else if(source.includes('zip')||source.includes('user')||c.source_file)priority+=100;if(c.approved===true||c.status==='approved')priority+=60;return semantic+priority;};
const rank=(copy,candidates)=>(Array.isArray(candidates)?candidates:[]).map(item=>({item,score:scoreCandidate(copy,item)})).filter(x=>Number.isFinite(x.score)&&x.score>0).sort((a,b)=>b.score-a.score);
const chooseSource=(copy,candidates)=>rank(copy,candidates)[0]?.item||null;
const choosePublishable=(copy,candidates)=>rank(copy,candidates).find(x=>publishable(x.item))?.item||null;
const mediaForProduct=id=>CONFIG.formalProductMedia.find(item=>item.id===String(id||''))||null;
const dmForProduct=id=>CURRENT_PHOTO_GATED_IDS.has(String(id||'').toLowerCase())?null:(CONFIG.formalDmMedia.find(item=>item.productId===String(id||''))||null);
const detectRole=copy=>{const text=String(copy||'');if(/試喝|3\s*罐免費|先試喝/.test(text))return'trial';if(/(?:^|[\s｜：:（）()])DM(?:$|[\s｜：:（）()])|詳細DM|產品DM|DM圖|DM海報/i.test(text))return'dm';return'product_or_lifestyle';};
const resolveMedia=(copy,candidates)=>{
 if(currentProductCopy(copy)){
  const original=choosePublishable(copy,candidates);
  if(original)return{status:'approved_existing',candidate:original,action:'use',authority:'verified_current_original_photo',approvalBatch:CONFIG.approvalBatch,role:detectRole(copy)};
  return{status:'needs_current_media_verification',candidate:null,action:'hold_for_current_authority',authority:'current-product-photo-master',approvalBatch:CONFIG.approvalBatch,role:detectRole(copy)};
 }
const role=detectRole(copy);if(role==='trial'&&semanticScore(copy,CONFIG.trialMedia)>0)return{status:'approved_existing',candidate:CONFIG.trialMedia,action:'use',authority:'trial_media',approvalBatch:CONFIG.approvalBatch,role};if(role==='dm'){const item=choosePublishable(copy,CONFIG.formalDmMedia);if(item)return{status:'approved_existing',candidate:item,action:'use',authority:'formal_dm_media',approvalBatch:CONFIG.approvalBatch,role};}const productItem=choosePublishable(copy,CONFIG.formalProductMedia.filter(item=>item.keywords.some(keyword=>normalize(copy).includes(normalize(keyword)))));if(productItem)return{status:'approved_existing',candidate:productItem,action:'use',authority:'formal_product_media',approvalBatch:CONFIG.approvalBatch,role};const usable=choosePublishable(copy,candidates);if(usable)return{status:'approved_existing',candidate:usable,action:'use',authority:'user_zip_approved',approvalBatch:CONFIG.approvalBatch,role};const source=chooseSource(copy,candidates);if(source)return{status:'needs_binary_sync',candidate:source,action:'sync_source_binary',authority:'user_zip_approved',approvalBatch:CONFIG.approvalBatch,role};return{status:'regenerate_if_missing',candidate:null,action:'regenerate',authority:'none',approvalBatch:CONFIG.approvalBatch,role,productGenerationRule:'must preserve current customer product display and verify identity/scale against products-v3; never redraw product'};};
const mediaForTopic=topic=>{const item=topic||{};if(item.imageMode==='official_trial')return CONFIG.trialMedia;if(item.imageMode==='official_product'){const ids=Array.isArray(item.productIds)?item.productIds:[];if(ids.length===1)return mediaForProduct(ids[0]);}return null;};
const loadJson=async sourceUrl=>{const response=await fetch(sourceUrl,{cache:'no-store',credentials:'same-origin'});if(!response.ok)throw new Error(`media catalog ${response.status}`);return response.json();};
const runtime={...CONFIG,latestCatalog:null,semanticScore,chooseSourceCandidate:chooseSource,chooseBestCandidate:choosePublishable,mediaForProduct,dmForProduct,mediaForTopic,detectRole,resolveMedia,needsBinarySync:(copy,candidates)=>resolveMedia(copy,candidates).status==='needs_binary_sync',needsGeneration:(copy,candidates)=>resolveMedia(copy,candidates).status==='regenerate_if_missing'};
runtime.loadLatestZipCatalog=async()=>{const local=await loadJson(CONFIG.latestZipCatalog);let publicCatalog=null;const publicUrl=String(local?.public_catalog||'').trim();if(publicUrl){try{publicCatalog=await fetch(publicUrl,{cache:'no-store'}).then(r=>r.ok?r.json():null);}catch{publicCatalog=null;}}const catalog={...local,public:publicCatalog,safeScenes:Array.isArray(publicCatalog?.safe_scene_priority)&&publicCatalog.safe_scene_priority.length?publicCatalog.safe_scene_priority:(Array.isArray(local.safe_scene_priority)?local.safe_scene_priority:[])};runtime.latestCatalog=catalog;document.documentElement.dataset.latestPostZip=local.source||'user-zip';document.documentElement.dataset.latestPostZipBinary=local.binary_sync?.status||'unknown';document.documentElement.dataset.formalMediaApprovalBatch=CONFIG.approvalBatch;window.dispatchEvent(new CustomEvent('xjw-latest-post-zip-ready',{detail:catalog}));return catalog;};
window.XJWFormalMediaPolicy=runtime;document.documentElement.dataset.formalMediaPolicy=CONFIG.runtime;
function installNote(){const host=document.querySelector('.publish-separation-note');if(!host||host.querySelector('[data-formal-media-policy-note]'))return;const note=document.createElement('p');note.dataset.formalMediaPolicyNote='true';note.innerHTML='<strong>目前配圖規則：</strong>一般產品貼文使用目前核准顧客正式產品圖；明確「DM／詳細DM」才使用目前核准詳細DM；30cc詳細DM使用8/14正式JPG；試喝文固定使用8/14最新小老闆正式試喝海報。products-v3只作產品身份與比例校正。任何換圖、重生成或改文案後一律退回草稿，再送待審核並重新完成16項。';host.appendChild(document.createElement('br'));host.appendChild(note);}
window.addEventListener('DOMContentLoaded',()=>{runtime.loadLatestZipCatalog().then(installNote).catch(installNote);});
})();
