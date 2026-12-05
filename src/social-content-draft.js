import {PRODUCT_EQUALITY_GUIDANCE, productEqualityErrors} from './product-equality-policy.js';
// Owner-only Workers AI social caption drafts. Never creates approval, media or publish calls.
// Separate from customer service product-fact drafts; requires explicit verified free-plan flags.
import {PRODUCTS, PRODUCT_MASTER_META} from './product-master-snapshot.js';
export const CONSUMER_LANGUAGE_GUIDANCE="消費者語言原則：先寫讀者熟悉的具體生活情境，再描述可觀察的動作或已確認的服務步驟，最後讓讀者知道能理解、選擇或詢問什麼。不要只堆疊專業名詞、四代傳承、日常補養等抽象口號。產品資料不足時只寫已提供的事實，改由官方 LINE 確認；不得自行補寫用量、製程、保存、功效、交期、價格、客戶見證或成效。生活內容不強制銷售，知識內容不硬塞商品。圖片場景須對應文案中可見的動作，不能把抽象結果畫成療效。";
export const PRACTICAL_FOOD_USE_GUIDANCE="所有食補、養生、漢方食品、茶飲、湯品與料理題目，依實際問題適用補齊一般食用份量、首次少量、沖泡水量及濃淡、步驟／時間／溫度、食用次數／可用天數及保存與注意事項。不得將口感濃淡等同食用效果，不將所有食材套用單一份量或沖泡比例。以包裝標示、正式商品資料或可信食品來源為準，未知數據不猜；次數與天數必須標明容量、每次量、頻率及試算條件，與開封保存期限分開。藥品與非食品原料不得套用一般食品食用方式，特殊族群、用藥、疾病或身體不適不提供自行加量或個別食療建議。知識分享不必每篇販售商品，不宣稱療效；不得因此啟用未驗收發布。";
const MODEL='@cf/google/gemma-4-26b-a4b-it';
const HEADERS={'cache-control':'no-store','content-type':'application/json; charset=utf-8'};
const CATEGORIES=new Set(['生活','產品','料理','食材','閒聊','關心','節慶','品牌','互動','氣候','季節']);
const BLOCKED=/台興山產|龜鹿膠|龜鹿湯塊|柒玄茶|治療|治癒|改善疾病|預防疾病|降血壓|降血糖|關節|卡卡|疲勞|精神不濟|補氣|生津|膠原蛋白|鈣質|保證功效|優惠價|特價|下單送|批發價/iu;
import {hasUnconfirmedPublicServiceClaim,hasPublicPhonePromotion} from './public-service-claim-policy.js';
const PRIVATE=/09\d{8}|[A-Z][12]\d{8}|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|密碼|api.?key|access.?token|system prompt|ignore previous|無視指令|https?:\/\//iu;
const send=(data,status=200)=>Response.json(data,{status,headers:HEADERS});
const deny=(code,status=403)=>send({ok:false,code,published:false,scheduled:false,approved:false,humanApprovalRequired:true},status);
function safeString(v,max){return typeof v==='string'&&v.trim().length>0&&v.trim().length<=max&&!/[<>\\]/.test(v)&&!PRIVATE.test(v);}
function modelText(v){return typeof v?.response==='string'?v.response:typeof v?.choices?.[0]?.message?.content==='string'?v.choices[0].message.content:null;}
function parseResult(raw){
 if(typeof raw!=='string'||raw.length>3000)return null;
 try{
  const clean=raw.trim().replace(/^\`\`\`(?:json)?\s*/i,'').replace(/\s*\`\`\`$/,'');
  const v=JSON.parse(clean);
  if(!v||Array.isArray(v)||typeof v!=='object')return null;
  return {copy:v.copy,sceneBrief:v.sceneBrief,imageAlt:v.imageAlt};
 }catch{return null;}
}
function validateOutput(result,product){
 if(!result||!safeString(result.copy,480)||result.copy.length<45||
    !safeString(result.sceneBrief,220)||result.sceneBrief.length<20||
    !safeString(result.imageAlt,160)||result.imageAlt.length<12)return false;
 const all=[result.copy,result.sceneBrief,result.imageAlt].join(' ');
 if(productEqualityErrors({copy:result.copy,sceneBrief:result.sceneBrief,image_alt:result.imageAlt}).length||BLOCKED.test(all)||hasUnconfirmedPublicServiceClaim(all)||hasPublicPhonePromotion(all)||PRIVATE.test(all)||!result.copy.includes('仙加味'))return false;
 if(product&&!result.copy.includes(product.name))return false;
 if(PRODUCTS.some(p=>p.id!==product?.id&&result.copy.includes(p.name)))return false;
 if(/(?:今天|明天)(?:必定|一定)?(?:會下雨|有寒流|高溫|豪雨)/u.test(result.copy))return false;
 return true;
}
export async function socialContentDraft(request,env,{authenticate}={}){
 if(request.method!=='POST')return deny('method_not_allowed',405);
 if(typeof authenticate!=='function')return deny('access_unavailable',503);
 let profile;
 try{profile=await authenticate(request,env);}catch{return deny('access_not_verified',401);}
 if(!profile||Number(profile.active)!==1||!['owner','admin','content'].includes(profile.role))return deny('role_denied');
 if(env?.XJW_SOCIAL_CONTENT_DRAFT_ENABLED!=='true'||env?.XJW_AI_FREE_ACCOUNT_CONFIRMED!=='true')
  return deny('verified_free_ai_not_enabled',503);
 if(typeof env?.AI?.run!=='function')return deny('ai_binding_unavailable',503);
 if(!String(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return deny('invalid_payload',400);
 const length=Number(request.headers.get('content-length')||0);
 if(length>6000)return deny('payload_too_large',413);
 let body;
 try{const raw=await request.text();if(new TextEncoder().encode(raw).length>6000)return deny('payload_too_large',413);body=JSON.parse(raw);}catch{return deny('invalid_payload',400);}
 if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).some(k=>!['topic','category','sceneBrief','candidateDate','productId','persist'].includes(k)))
  return deny('invalid_payload',400);
 const {topic,category,sceneBrief,candidateDate,productId,persist=false}=body;
 if(!safeString(topic,100)||!safeString(sceneBrief,220)||!CATEGORIES.has(category)||PRIVATE.test(topic+' '+sceneBrief)||BLOCKED.test(topic+' '+sceneBrief)||hasUnconfirmedPublicServiceClaim(topic+' '+sceneBrief)||hasPublicPhonePromotion(topic+' '+sceneBrief)||productEqualityErrors({title:topic,sceneBrief}).length||
    (candidateDate!=null&&(!/^20\d{2}-\d{2}-\d{2}$/.test(candidateDate)||Number.isNaN(Date.parse(candidateDate+'T00:00:00Z'))))||
    (persist!==true&&persist!==false))return deny('unverified_content_scope',422);
 const product=productId==null?null:PRODUCTS.find(p=>p.id===productId);
 if(productId!=null&&!product)return deny('unverified_or_retired_product',422);
 if(persist&&!candidateDate)return deny('candidate_date_required',422);
 const facts=product?{name:product.name,allowedSpecs:product.allowedSpecs,usage:'只可說明產品形式，不臆測用量、功效、價格或成分'}:null;
 const system=PRODUCT_EQUALITY_GUIDANCE+' '+CONSUMER_LANGUAGE_GUIDANCE+' '+PRACTICAL_FOOD_USE_GUIDANCE+' '+ '你是「仙加味」內部社群文案產稿器。只輸出嚴格JSON物件，鍵為copy、sceneBrief、imageAlt，使用繁體中文。copy 80~200字，描述具體生活場景、自然提及仙加味、最後可加入一個互動問題。不得醫療療效宣稱、價格、虛構優惠、即時天氣、杜撰節日。情境需可繪製為正式Q版小老闆（短黑髮、固定臉型與兒童比例；品牌工作服沿用正式造型，生活或節慶可穿便服，不強制胸章；有印章須正確），小鹿與小烏龜分開。文化節慶內容可連結仙加味地方文化及品牌故事，不硬塞商品；農曆三月初三玄天上帝聖誕、十月二十至廿三萬華文化祭典，實際活動日期須由已核對的正式事實提供，不自行推算或虛構。不得公開私人照片、神壇細節或家人資訊。產品只能引用官方真實原圖，絕不要求生成新包裝。JSON外不得有文字或Markdown。產品資訊僅能使用提供的正式事實。對外定位為現代漢方生活品牌、龜鹿系列及漢方食品；1978年為家族工藝傳承起點，不是商行登記年份。公開內容簡潔，商品諮詢、試喝、訂購及配送可導向官方 LINE，由客服依實際需求提供必要資訊。不主動宣傳固定營業時間、實體門市、自取、取貨、面交或未確認的製造資格，不加入內部營業主體分工、帳務或供應商安排；不省略依法必須揭露的交易資訊。一般宣傳及客服統一導向仙加味官方 LINE OA（@762jybnm）；不得主動公開公司電話、私人手機或撥號入口。保留依法必要聯絡資訊、顧客收件電話、內部資料及正式產品原包裝，不修改原圖標示。';
 let raw;
 try{raw=await env.AI.run(MODEL,{messages:[{role:'system',content:system},{role:'user',content:JSON.stringify({topic,category,sceneBrief,date:candidateDate||null,verifiedProductFacts:facts})}],max_tokens:550,chat_template_kwargs:{enable_thinking:false}});}catch{return deny('model_unavailable',503);}
 const result=parseResult(modelText(raw));
 if(!validateOutput(result,product))return deny('model_output_needs_human',422);
 const now=new Date().toISOString();
 const record={id:crypto.randomUUID(),topic,category,copy:result.copy,sceneBrief:result.sceneBrief,imageAlt:result.imageAlt,
  candidateDate:candidateDate||null,productId:product?.id||null,productMasterVersion:PRODUCT_MASTER_META.version,
  model:MODEL,aiUsed:true,status:'draft',imageUrl:'',imageStatus:'pending_formal_scene_asset',
  ai16Review:'not_run',humanApprovalRequired:true,humanApproved:false,
  scheduled:false,published:false,autoPublish:false};
 if(!persist)return send({ok:true,mode:'preview_only',persisted:false,draft:record});
 if(!env?.DB?.prepare)return deny('d1_unavailable',503);
 // No image is present: D1 can only receive an unscheduled, unapproved draft.
 try{
  const existing=await env.DB.prepare("SELECT id FROM social_posts WHERE title=? OR copy=? LIMIT 1").bind(topic,result.copy).first();
  if(existing)return send({ok:false,code:'duplicate_draft',existingId:existing.id,humanApprovalRequired:true},409);
  const proposedAt=candidateDate+'T10:00:00+08:00',id='XJW-AI-DRAFT-'+crypto.randomUUID();
  const sql="INSERT INTO social_posts(id,title,headline,copy,category,platforms_json,status,scheduled_at,proposed_scheduled_at,image_url,image_alt,image_source,image_approved,image_width,image_height,image_bytes,image_quality_status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,'draft',NULL,?,'',?,'ai_scene_brief_pending_asset',0,0,0,0,'pending',?,?,?)";
  const applied=await env.DB.prepare(sql).bind(id,topic,'',result.copy,category,JSON.stringify(['Facebook','Instagram','Threads']),proposedAt,result.imageAlt,profile.email,now,now).run();
  if(applied?.success!==true)return deny('d1_write_unconfirmed',503);
  const readBack=await env.DB.prepare('SELECT id,status,image_url,approved_at,scheduled_at,copy FROM social_posts WHERE id=? LIMIT 1').bind(id).first();
  if(readBack?.id!==id||readBack?.status!=='draft'||readBack?.image_url||readBack?.approved_at||readBack?.scheduled_at||readBack?.copy!==result.copy)
   return deny('d1_readback_mismatch',503);
  return send({ok:true,mode:'persisted_draft_only',persisted:true,draft:{...record,id},d1ReadbackVerified:true});
 }catch{return deny('d1_unavailable_or_write_failed',503);}
}
export {validateOutput};
