"use strict";
(function(){
 const path='/api/private-mascot-reference',maxBytes=1024*1024;
 async function hash(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 }
 async function verifyOriginal(file){
  if(!file||file.size<3||file.size>maxBytes||file.type!=='image/jpeg')throw Error('請選擇未壓縮的正式 JPG 原圖（1MB 以內）。');
  const bytes=await file.arrayBuffer(),b=new Uint8Array(bytes);
  if(b[0]!==255||b[1]!==216||b[2]!==255)throw Error('檔案內容不是 JPG。');
  return {bytes,sha256:await hash(bytes)};
 }
 async function checkOwner(fetcher){
  const res=await fetcher('/api/me',{credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(!res.ok)return false;
  const profile=await res.json();
  return profile.role==='owner'&&Number(profile.active)===1&&!profile.maintenance_no_login;
 }
 async function readReference(fetcher){
  const res=await fetcher(path,{credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(res.status===404)return null;
  if(!res.ok||res.headers.get('content-type')!=='image/jpeg')throw Error('私人母圖讀取未通過，請確認登入及儲存狀態。');
  const bytes=await res.arrayBuffer();
  if(bytes.byteLength<3||bytes.byteLength>maxBytes)throw Error('私人母圖回讀大小異常。');
  return {bytes:bytes.byteLength,sha256:await hash(bytes)};
 }
 async function importReference(fetcher,file,confirmed){
  if(!confirmed)throw Error('請先確認私人匯入用途。');
  if(!await checkOwner(fetcher))throw Error('僅系統擁有者可匯入。');
  const checked=await verifyOriginal(file);
  const res=await fetcher(path,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'content-type':'image/jpeg','x-xjw-confirm-private-reference':checked.sha256},body:checked.bytes});
  const result=await res.json();
  if(!res.ok||!['imported','already_imported'].includes(result.code)||result.public!==false||result.publishable!==false||result.sha256!==checked.sha256||result.bytes!==checked.bytes.byteLength)throw Error('未匯入：原圖、權限或儲存驗證未通過。');
  const saved=await readReference(fetcher);
  if(!saved||saved.sha256!==checked.sha256||saved.bytes!==checked.bytes.byteLength)throw Error('匯入回應已收到，但原圖回讀尚未驗證。請勿重複匯入。');
  return saved;
 }
 if(typeof module==='object'&&module.exports){module.exports={verifyOriginal,checkOwner,readReference,importReference};return;}
 const get=id=>document.getElementById(id);
 const check=get('private-mascot-check'),controls=get('private-mascot-controls'),file=get('private-mascot-file'),confirm=get('private-mascot-confirm'),button=get('private-mascot-import'),status=get('private-mascot-status');
 if(!check||!controls||!file||!confirm||!button||!status)return;
 let busy=false,owner=false;
 const update=()=>{check.disabled=busy;button.disabled=busy||!owner||!confirm.checked||!file.files?.length;};
 const fetcher=(...args)=>fetch(...args);
 check.addEventListener('click',async()=>{
  if(busy)return;busy=true;owner=false;controls.hidden=true;update();status.textContent='正在檢查私人母圖…';
  try{owner=await checkOwner(fetcher);if(!owner){status.textContent='僅系統擁有者可操作。';return;}
   const saved=await readReference(fetcher);controls.hidden=false;
   status.textContent=saved?'私人母圖已通過伺服器及瀏覽器回讀驗證。':'尚未匯入；請選擇正式核准的 JPG 原圖。';
  }catch{status.textContent='無法確認私人母圖狀態；未更動資料。';}finally{busy=false;update();}
 });
 file.addEventListener('change',update);confirm.addEventListener('change',update);
 button.addEventListener('click',async()=>{
  if(busy||!owner||!confirm.checked||!file.files?.length)return;busy=true;update();status.textContent='正在驗證並匯入私人原圖…';
  try{await importReference(fetcher,file.files[0],confirm.checked);status.textContent='私人母圖已匯入，SHA-256 與實際回讀一致。未核准或發布任何貼文。';file.value='';confirm.checked=false;}
  catch(error){status.textContent=error instanceof Error?error.message:'未能完成匯入驗收。';}
  finally{busy=false;update();}
 });
})();
