// Image provenance belongs to the referenced URL, not to the remaining copy.
// A replacement without new provenance must not inherit an old image's claim.
export function resolvePostImageSource(before,patch){
  const previousUrl=String(before?.image_url??'').trim();
  const nextUrl=String(patch?.image_url??previousUrl).trim();
  if(nextUrl===previousUrl)return String(patch?.image_source??before?.image_source??'').trim();
  const explicit=String(patch?.image_source??'').trim();
  if(explicit)return explicit;
  return nextUrl?'圖片網址已更新｜來源待確認':'未指定圖片';
}
