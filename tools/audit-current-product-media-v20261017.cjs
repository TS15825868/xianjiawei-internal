"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const led=JSON.parse(fs.readFileSync("assets/data/current-product-photo-authority-v20261017.json","utf8"));
const hist=JSON.parse(fs.readFileSync("assets/data/real-product-photo-public-map-v20261016.json","utf8"));
const expectedLuerong="https://ts15825868.github.io/xianjiawei/images/catalog-clean-studio-v20261016-v5/luerong-fen-closed-detail.webp";
const products=JSON.parse(fs.readFileSync("config/official-products.json","utf8"));
const visual=JSON.parse(fs.readFileSync("ops/formal-visual-asset-authority-20261105.json","utf8"));
const currentLuerong=visual.products.find(p=>p.id==="luerong-fen");
assert.equal(currentLuerong.path,new URL(expectedLuerong).pathname.split("/xianjiawei/")[1]);
assert.equal(currentLuerong.gitBlobSha,"c583c973c6a52807841732b191e92dfc980be696");
assert.equal(currentLuerong.sourceSha256,"f507493dab13b6936d9de47f789d201033bf984747e9683de58bc68f9067d634");
assert.equal(products.products.find(p=>p.id==="luerong-fen").approvedProductImage,expectedLuerong);
const guard=fs.readFileSync("assets/js/product-authority-guard.js","utf8");
assert.ok(Number.isInteger(led.publicProductCount) && led.publicProductCount>0);
assert.equal(hist.publicAssets.length,led.publicProductCount);
for(const p of hist.publicAssets){
 const main=new URL(p.websiteMain);
 assert.equal(main.origin,"https://ts15825868.github.io","Public photo domain mismatch: "+p.id);
 assert.ok(main.pathname.startsWith("/xianjiawei/images/"),"Public product photo path must stay on website: "+p.id);
 if(p.id==="luerong-fen")assert.equal(p.websiteMain,expectedLuerong,"Only the exact label-verified closed jar may be current");
 else assert.ok((main.pathname.includes("/catalog-owner-final-v20261017/") || (["royalherb-erzhenbao-64","uboss-sizhenbao"].includes(p.id) && main.pathname === `/xianjiawei/images/catalog-real-owner-v20261019/${p.id}-front.png`)),"Use only actual approved carton photo: "+p.id);
 assert.ok((p.websiteDetailImages||[]).every(url=>{
   const detail=new URL(url);
   return detail.origin===main.origin && detail.pathname.startsWith("/xianjiawei/images/");
 }),"Mixed/unverified product detail image hosts: "+p.id);
 assert.equal(p.websiteMain,led.mainImages[p.id]);
}
for(const id of ["guilu-gao","guilu-drink-30","guilu-drink-180","luerong-fen"]){
 assert.ok(guard.includes(led.mainImages[id].split("?")[0].replace("https://ts15825868.github.io/xianjiawei/","")));
}
assert.ok(Array.isArray(led.pendingProducts));
assert.ok(led.pendingProducts.every(x=>x.public===false));
console.log("PASS ERP public product photo authority and pending real-package review items for "+hist.publicAssets.length+" entries");
