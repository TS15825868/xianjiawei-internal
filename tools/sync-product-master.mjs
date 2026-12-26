import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE=path.dirname(fileURLToPath(import.meta.url));
const ROOT=path.resolve(HERE,'..');
const SNAPSHOT_PATH=path.join(ROOT,'src/product-master-snapshot.js');
const CLIENT_PATH=path.join(ROOT,'assets/js/current-public-product-master.js');
const EVIDENCE_IDS_PATH=path.join(ROOT,'src/current-public-product-ids.cjs');
const OFFICIAL_RAW_URL='https://raw.githubusercontent.com/TS15825868/xianjiawei/main/public-product-master.json';
const OFFICIAL_REST_URL='https://api.github.com/repos/TS15825868/xianjiawei/contents/public-product-master.json?ref=main';
const MASTER_URL=process.env.PRODUCT_MASTER_URL||OFFICIAL_RAW_URL;
const USER_AGENT='xianjiawei-internal-current-public-authority';
const MAX_MASTER_BYTES=1_000_000;
const EXPECTED_IDS=['guilu-gao','guilu-drink-30','guilu-drink-180','luerong-fen'];

function decodeOfficialContents(entry){
  if(entry?.type!=='file'||entry.path!=='public-product-master.json'||entry.name!=='public-product-master.json'||
     entry.encoding!=='base64'||typeof entry.content!=='string'||!Number.isSafeInteger(entry.size)||
     entry.size<=0||entry.size>MAX_MASTER_BYTES||!(/^[0-9a-f]{40}$/.test(entry.sha||''))||
     entry.content.length>Math.ceil(MAX_MASTER_BYTES/3)*4+MAX_MASTER_BYTES/30)
    throw new Error('官方 REST 產品母資料格式錯誤');
  const encoded=entry.content.replace(/[\r\n]/g,'');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)||encoded.length%4!==0)throw new Error('官方 REST 產品母資料 Base64 錯誤');
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded||bytes.length!==entry.size)throw new Error('官方 REST 產品母資料內容長度錯誤');
  const hash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(hash!==entry.sha)throw new Error('官方 REST 產品母資料 Git blob SHA 不符');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function transientStatus(status){return status===408||status===429||status>=500&&status<=599;}
export async function fetchMaster({fetchImpl=fetch,masterUrl=MASTER_URL,masterFile=process.env.PRODUCT_MASTER_FILE}={}){
  let master;
  if(masterFile)master=JSON.parse(fs.readFileSync(masterFile,'utf8'));
  else{
    const options={headers:{'user-agent':USER_AGENT},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)};
    let response,transportFailure=false;
    try{response=await fetchImpl(masterUrl,options);}
    catch(error){
      // The official raw host can be temporarily unavailable. Only its exact
      // canonical URL may use a second authoritative source, never a mirror.
      if(masterUrl!==OFFICIAL_RAW_URL)throw error;
      transportFailure=true;
    }
    if(response?.ok)master=await response.json();
    else if(masterUrl===OFFICIAL_RAW_URL&&(transportFailure||transientStatus(response?.status))){
      // One bounded official GitHub Contents request at the same repo/path/main.
      // No local snapshot is ever substituted for an unavailable live source.
      const backup=await fetchImpl(OFFICIAL_REST_URL,{headers:{'user-agent':USER_AGENT,accept:'application/vnd.github+json'},
        redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!backup.ok)throw new Error(`無法下載目前公開產品母資料：raw ${transportFailure?'network':response.status}，官方 REST HTTP ${backup.status}`);
      master=decodeOfficialContents(await backup.json());
      console.log('官方產品母資料：raw 暫時不可用，已讀取相同 main 路徑的 GitHub REST 內容');
    }else throw new Error(`無法下載目前公開產品母資料：HTTP ${response?.status??'unknown'}`);
  }
  if(master?.authority!=='user-confirmed-current')throw new Error('目前公開產品母資料 authority 錯誤');
  if(!Array.isArray(master?.products)||!master.products.length||master.productCount!==master.products.length)throw new Error('官網公開產品數與母資料不一致');
  const ids=master.products.map(item=>item.id);
  if(ids.some(id=>!id)||new Set(ids).size!==ids.length||!EXPECTED_IDS.every(id=>ids.includes(id)))throw new Error('公開產品ID重複、空白或缺少核心產品');
  if(ids.includes('qixuan-guilu-drink-powder'))throw new Error('柒玄茶暫緩公開，不得自動上架');
  if(!master.products.find(p=>p.id==='guilu-drink-30')?.usage?.includes('可依個人需求調整'))throw new Error('30cc缺少可依個人需求調整');
  return master;
}

const OPTIONAL_EDITOR_USAGE_IDS=new Set(['luerong-fen']);

function selected(source){
  const usagePrimary=OPTIONAL_EDITOR_USAGE_IDS.has(source.id)?'':String(source?.usagePrimary||source?.usage?.[0]||'').trim();
  const usageAdjustment=String(source?.usageAdjustment||source?.usage?.find?.(item=>String(item||'').trim()==='可依個人需求調整')||'').trim();
  const detailUnitApprox=String(source?.detailUnitApprox||source?.detail||'').trim();
  return {
    id:source.id,
    name:source.name,
    allowedSpecs:[source.specification],
    ingredients:[...(source.ingredients||[])],
    usage:[...(source.usage||[])],
    ...(Array.isArray(source.storage)?{storage:[...source.storage]}:{}),
    ...(usagePrimary?{usagePrimary}:{}),
    ...(usageAdjustment?{usageAdjustment}:{}),
    ...(source.usageTiming?{usageTiming:source.usageTiming}:{}),
    ...(detailUnitApprox?{detailUnitApprox}:{})
  };
}

function render(master){
  const products=master.products.map(selected);
  const freezeFields=new Set(['allowedSpecs','ingredients','usage','storage']);
  const lines=products.map(product=>{
    const fields=Object.entries(product).map(([name,value])=>{
      const content=JSON.stringify(value);
      return JSON.stringify(name)+':'+(freezeFields.has(name)?'Object.freeze('+content+')':content);
    });
    return '  Object.freeze({'+fields.join(',')+'})';
  });
  return `// AUTO-GENERATED FROM ${MASTER_URL}\n// Do not hand-edit product facts here. Run: npm run sync:product-master\n// Website public authority follows the latest public product master; ERP may retain additional internal/deferred records elsewhere.\nexport const PRODUCT_MASTER_META=Object.freeze({\n  authority:${JSON.stringify(master.authority)},\n  version:${JSON.stringify(master.version)},\n  source:${JSON.stringify(MASTER_URL)},\n  productCount:${master.productCount}\n});\n\nexport const PRODUCTS=Object.freeze([\n${lines.join(',\n')}\n]);\n`;
}

function renderClient(master){
  const products=master.products.map(source=>({
    ...selected(source),spec:source.specification,
    // Keep the editor’s pre-existing validation requirement small; optional
    // advice belongs in usage and must not invalidate existing records.
    usagePrimary: OPTIONAL_EDITOR_USAGE_IDS.has(source.id)?'':[...(source.usage||[]).slice(0,1),source.usageAdjustment||source.usage?.find(x=>x==='可依個人需求調整'),source.usageTiming]
      .map(value=>String(value||'').trim()).filter(Boolean)
      .reduce((parts,value)=>parts.some(part=>part.includes(value))?parts:[...parts,value],[]).join('；')
  }));
  return `// Generated from current public-product-master.json; never removes ERP internal records.\nwindow.XJW_CURRENT_PUBLIC_PRODUCTS=Object.freeze(${JSON.stringify(products)}.map(product=>Object.freeze(product)));\n`;
}

function renderEvidenceIds(master){
  return '// Generated from current public-product-master.json; do not hand-edit.\nmodule.exports=Object.freeze('+JSON.stringify(master.products.map(p=>p.id))+');\n';
}

async function assertSnapshot(master){
  const moduleUrl=`${pathToFileURL(SNAPSHOT_PATH).href}?v=${Date.now()}`;
  const snapshot=await import(moduleUrl);
  if(snapshot.PRODUCT_MASTER_META?.authority!==master.authority)throw new Error('ERP 快照 authority 與目前公開母資料不同步');
  if(snapshot.PRODUCT_MASTER_META?.version!==master.version)throw new Error(`ERP 快照版本 ${snapshot.PRODUCT_MASTER_META?.version||'missing'} 與目前公開母資料 ${master.version} 不同步`);
  const actual=(snapshot.PRODUCTS||[]).map(product=>({
    id:product.id,
    name:product.name,
    allowedSpecs:[...(product.allowedSpecs||[])],
    ingredients:[...(product.ingredients||[])],
    usage:[...(product.usage||[])],
    ...(Array.isArray(product.storage)?{storage:[...product.storage]}:{}),
    ...(product.usagePrimary?{usagePrimary:product.usagePrimary}:{}),
    ...(product.usageAdjustment?{usageAdjustment:product.usageAdjustment}:{}),
    ...(product.usageTiming?{usageTiming:product.usageTiming}:{}),
    ...(product.detailUnitApprox?{detailUnitApprox:product.detailUnitApprox}:{})
  }));
  const expected=master.products.map(selected);
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error('ERP 產品守門快照與目前公開產品母資料不同步；請執行 npm run sync:product-master');
  if(!fs.existsSync(CLIENT_PATH)||fs.readFileSync(CLIENT_PATH,'utf8')!==renderClient(master))throw new Error('ERP前端公開產品清單尚未跟最新母資料同步');
  if(!fs.existsSync(EVIDENCE_IDS_PATH)||fs.readFileSync(EVIDENCE_IDS_PATH,'utf8')!==renderEvidenceIds(master))throw new Error('AI產品圖片審核清單尚未跟最新公開母資料同步');
}

async function main(){
  const master=await fetchMaster();
  if(process.argv.includes('--write')){
    fs.writeFileSync(SNAPSHOT_PATH,render(master),'utf8');
    fs.writeFileSync(CLIENT_PATH,renderClient(master),'utf8');
    fs.writeFileSync(EVIDENCE_IDS_PATH,renderEvidenceIds(master),'utf8');
    console.log(`SYNCED ERP public product snapshot <- ${master.version}`);
    return;
  }
  await assertSnapshot(master);
  console.log(`PASS ERP public product authority ${master.version}`);
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{
  console.error(error.message||error);
  process.exit(1);
});
