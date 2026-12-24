import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadPolicy(){
 const window={
  addEventListener(){},
  dispatchEvent(){}
 };
 const document={documentElement:{dataset:{}},querySelector(){return null}};
 const code=fs.readFileSync('assets/js/formal-media-policy-v20260810.js','utf8');
 vm.runInNewContext(code,{window,document,URL,console}, {filename:'formal-media-policy-v20260810.js'});
 assert.ok(window.XJWFormalMediaPolicy);
 return window.XJWFormalMediaPolicy;
}
test('official 2026/10/17 four products retain original role, no automatic fake replacements',()=>{
 const p=loadPolicy();
 assert.equal(p.formalProductMedia.length,4);
 const original=p.mediaForProduct('guilu-gao');
 assert.equal(original.id,'guilu-gao');
 assert.equal(original.role,'official-product-image');
 assert.equal(original.approved,true);
 assert.ok(original.public_url.includes('images/catalog-owner-final-v20261017/guilu-gao-main.webp'));
 assert.equal(p.resolveMedia('仙加味龜鹿膏100g／罐',[]).authority,'formal_product_media');
});
test('current jelly, soup blocks and qixuan require independently verified product photos, not legacy hard retirement',()=>{
 const p=loadPolicy();
 for(const [id,copy] of [['guilu-jiao','龜鹿膠600g'],['guilu-tangkuai','龜鹿湯塊75g'],['qixuan-tea','柒玄茶調飲粉']]){
  assert.equal(p.mediaForProduct(id),null);
  assert.equal(p.dmForProduct(id),null);
  const result=p.resolveMedia('仙加味 '+copy,[]);
  assert.equal(result.status,'needs_current_media_verification');
  assert.equal(result.candidate,null);
  assert.equal(result.action,'hold_for_current_authority');
 }
 assert.equal(p.formalDmMedia.some(x=>x.productId==='guilu-jiao'),true,'historical DM references should remain for internal archive, not public use');
});
test('retired media cannot reenter through generic ZIP ranking or explicit DM intent',()=>{
 const p=loadPolicy();
 const source={id:'guilu-jiao-dm',productId:'guilu-jiao',public_url:'https://ts15825868.github.io/xianjiawei/images/dm-final/06_guilu-jiao-600g-dm.jpg',source:'user-zip',approved:true,binary_ready:true,keywords:['仙加味','龜鹿膠']};
 assert.equal(p.chooseSourceCandidate('仙加味', [source]),null);
 assert.equal(p.chooseBestCandidate('仙加味', [source]),null);
 assert.equal(p.resolveMedia('仙加味 龜鹿膠 詳細DM',[source]).status,'needs_current_media_verification');
});
test('explicit current-product original-photo provenance lifts only media hold, never review/publish gate',()=>{
 const p=loadPolicy();
 const verified={id:'guilu-tangkuai-owner-photo',productId:'guilu-tangkuai',
  public_url:'https://ts15825868.github.io/xianjiawei/images/owner-approved-guilu-tangkuai.png',
  keywords:['龜鹿湯塊'],approved:true,binary_ready:true,
  currentProductAuthorityVerified:true,originalPhotoPixelsVerified:true};
 const result=p.resolveMedia('仙加味 龜鹿湯塊75g日常料理',[verified]);
 assert.equal(result.action,'use');
 assert.equal(result.candidate.id,verified.id);
 assert.equal(p.resolveMedia('仙加味 龜鹿湯塊75g日常料理',[{...verified,originalPhotoPixelsVerified:false}]).action,'hold_for_current_authority');
});

test('newer independently authorized product sources are not blocked only because not one of four old products',()=>{
 const p=loadPolicy();
 const newer={id:'royalherb-erzhenbao-64',public_url:'https://ts15825868.github.io/xianjiawei/images/catalog-owner-final-v20261017/royalherb-erzhenbao-64-main.webp',source:'user-verified',approved:true,binary_ready:true,keywords:['二珍寶']};
 const result=p.resolveMedia('仙加味 二珍寶', [newer]);
 assert.equal(result.action,'use');
 assert.equal(result.candidate.id,newer.id);
});

test('corrupt original primary jpg and visually unusable trial PNG are not publishable media',()=>{
 const p=loadPolicy();
 for(const img of ['https://ts15825868.github.io/xianjiawei/assets/reference/heygen/mascot-primary-v20260818.jpg','https://ts15825868.github.io/xianjiawei/images/customer-display-v20260812/trial-small-boss.png']){
  const candidate={id:'bad-original',public_url:img,binary_ready:true,approved:true,source:'user-zip',keywords:['仙加味'],scene:'仙加味'};
  assert.equal(p.chooseBestCandidate('仙加味',[candidate]),null);
  assert.equal(p.resolveMedia('仙加味',[candidate]).action,'regenerate');
 }
});

test('only 鹿茸粉 recommendation uses the exact current-label verified official gallery image, not the superseded jar photo',()=>{
 const p=loadPolicy();
 const expected='https://ts15825868.github.io/xianjiawei/images/catalog-clean-studio-v20261016-v5/luerong-fen-closed-detail.webp';
 const old='https://ts15825868.github.io/xianjiawei/images/catalog-owner-final-v20261017/luerong-fen-main.webp';
 const jar=p.mediaForProduct('luerong-fen');
 assert.equal(jar.public_url,expected);assert.equal(jar.source,'current-label-verified-official-gallery-20261021');assert.equal(jar.alt,'仙加味鹿茸粉75g完整閉罐實物圖');assert.equal(jar.approved,true);assert.equal(jar.binary_ready,true);
 assert.equal(jar.sha256,'f507493dab13b6936d9de47f789d201033bf984747e9683de58bc68f9067d634');
 assert.deepEqual([jar.width,jar.height,jar.bytes],[1122,1402,69636]);
 assert.equal(p.mediaForTopic({imageMode:'official_product',productIds:['luerong-fen']}).public_url,expected);
 assert.equal(p.resolveMedia('仙加味 鹿茸粉75g',[]).candidate.public_url,expected);
 const oldZip={id:'old-zip',public_url:old+'?v=archive',approved:true,binary_ready:true,keywords:['鹿茸粉']};
 assert.equal(p.chooseBestCandidate('鹿茸粉',[oldZip]),null);
 assert.equal(p.resolveMedia('鹿茸粉',[oldZip]).candidate.public_url,expected);
 const other={...oldZip,id:'other-source',public_url:'https://example.invalid/photo/luerong-fen-main.webp'};
 assert.equal(p.chooseBestCandidate('鹿茸粉',[other]),other,'independent source remains accessible');
 for(const id of ['guilu-gao','guilu-drink-30','guilu-drink-180'])
  assert.equal(p.mediaForProduct(id).public_url,'https://ts15825868.github.io/xianjiawei/images/catalog-owner-final-v20261017/'+id+'-main.webp?v=20261021-current-product-media-v4');
 assert.ok(p.dmForProduct('luerong-fen').public_url.includes('/images/dm-final/04_luerong-fen-75g-dm.jpg'));
 const reg=fs.readFileSync('assets/js/post-regenerate-policy-v1.js','utf8');
 const win={fetch:async()=>{},addEventListener(){}};const doc={documentElement:{},readyState:'loading',addEventListener(){}};
 const Observer=class{observe(){}};
 vm.runInNewContext(reg,{window:win,document:doc,MutationObserver:Observer,console,URL});
 assert.equal(win.XJWGenerationPolicy.officialProducts['鹿茸粉75g'],expected);
 assert.ok(win.XJWGenerationPolicy.hardRules.includes(expected+'\n'));
 assert.ok(win.XJWGenerationPolicy.hardRules.includes('最新核對的正式完整產品實物圖（主圖或相符實物相簿）'));
 assert.ok(win.XJWGenerationPolicy.hardRules.includes('鹿茸粉75g採用已核對2026/10/21實物標籤的官網完整閉罐實物相簿圖，並非官網主圖'));
 assert.ok(!win.XJWGenerationPolicy.hardRules.includes(old));
 assert.ok(win.XJWGenerationPolicy.hardRules.includes('不得以任何生成方式重畫包裝')||win.XJWGenerationPolicy.hardRules.includes('AI絕對不得重畫'));
 // Public canonical web mirror remains unchanged; this only updates the two ERP recommendations.
 const mirror=JSON.parse(fs.readFileSync('assets/data/current-product-photo-authority-v20261017.json','utf8'));
 assert.ok(mirror.mainImages['luerong-fen'].startsWith(old+'?'));
 const html=fs.readFileSync('publishing.html','utf8');
 assert.ok(html.includes('formal-media-policy-v20260810.js?v=20261225-luerong-gallery-v5'));
 assert.ok(html.includes('post-regenerate-policy-v1.js?v=20261225-luerong-gallery-v2'));
});
