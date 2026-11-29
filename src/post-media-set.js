const ID=/^IMG-ORIG-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA=/^[a-f0-9]{64}$/;
export async function resolveOriginalMediaSet(env,items,origin){
  if(!Array.isArray(items)||items.length<2||items.length>10)throw Error('完整輪播需2至10張，發布時另核對各平台上限');
  const out=[],ids=new Set(),hashes=new Set();
  for(const [position,item] of items.entries()){
    const id=String(item?.id||''),sha256=String(item?.sha256||''),alt=String(item?.alt||'').trim();
    if(!ID.test(id)||!SHA.test(sha256)||alt.length<8||alt.length>500||ids.has(id)||hashes.has(sha256))throw Error('原圖識別、SHA-256、圖片說明或重複圖片不合格');
    const row=await env.DB.prepare('SELECT m.bytes,m.width,m.height,m.mime_type,s.sha256,s.bytes AS original_bytes FROM media_assets m JOIN original_image_sets s ON s.asset_id=m.id WHERE m.id=?').bind(id).first();
    if(!row||row.sha256!==sha256||row.bytes!==row.original_bytes||!Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>5*1024*1024||!Number.isSafeInteger(row.width)||row.width<1||!Number.isSafeInteger(row.height)||row.height<1||!/^image\/(jpeg|jpg|png|webp)$/.test(row.mime_type))throw Error('原圖媒體庫紀錄不完整或與上傳證據不一致');
    ids.add(id);hashes.add(sha256);
    out.push({position,id,url:new URL('/media/'+encodeURIComponent(id),origin).href,sha256,alt,bytes:row.bytes,width:row.width,height:row.height});
  }
  return out;
}
export function matchesBoundMediaSet(row,reviewed){
  try{
    const bound=JSON.parse(row.media_set_json);
    return Array.isArray(bound)&&bound.length>=2&&Array.isArray(reviewed)&&bound.length===reviewed.length&&bound[0].url===row.image_url&&bound[0].alt===row.image_alt&&bound.every((a,i)=>a.position===i&&a.url===reviewed[i]?.url&&a.sha256===reviewed[i]?.sha256&&a.alt===reviewed[i]?.alt);
  }catch{return false}
}
