const assert=require('node:assert/strict');
const test=require('node:test');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const src=readFileSync(require('node:path').join(__dirname, '../assets/js/line-support-topics.js'),'utf8');
function element(){return {value:'',textContent:'',hidden:true,children:[],add(){},addEventListener(){},append(x){this.children.push(x)},replaceChildren(...x){this.children=x},insertCell(){const x=element();this.append(x);return x},insertRow(){return this.insertCell()}}}
async function setup(previews){
  const els=new Map(), calls=[];
  const get=id=>{if(!els.has(id))els.set(id,element());return els.get(id)};
  const result=body=>({ok:true,status:200,json:async()=>body});
  await vm.runInNewContext(src,{Option:class{},document:{getElementById:get,createElement:element},fetch:async(url,options)=>{
    calls.push({url,options});
    if(url==='/api/line-support-topics')return result({topics:['first','second'].map(category=>({category,occurrences:1,review_state:'pending'}))});
    if(url.endsWith('&view=approved')){const next=previews.shift();return next===false?{ok:false,status:403}: result({approved:next});}
    return result({versions:[{revision:3,state:'draft',question:'最新草稿',answer:'未核准'}]});
  }});
  const open=i=>get('support-topics').children[i].children[4].children[0].onclick();
  await open(0);
  return {get,calls,open,view:()=>get('knowledge-preview').onclick()};
}
test('顯示有效的核准版本，不更動草稿且只讀取',async()=>{
 const x=await setup([{category:'first',revision:2,question:'問',answer:'<b>純文字</b>'}]);
 await x.view();
 assert.equal(x.get('knowledge-preview-result').hidden,false);
 assert.equal(x.get('knowledge-preview-answer').textContent,'<b>純文字</b>');
 assert.equal(x.get('knowledge-answer').value,'未核准');
 assert.equal(x.calls.at(-1).url,'/api/line-support-knowledge?category=first&view=approved');
 assert.equal(x.calls.at(-1).options.cache,'no-store');
 assert.ok(x.calls.every(c=>!c.options?.method));
});
test('換分類清除舊文字，空結果不顯示草稿或舊答案',async()=>{
 const x=await setup([{category:'first',revision:2,question:'問',answer:'舊文字'},null]);
 await x.view();
 await x.open(1);
 assert.equal(x.get('knowledge-preview-answer').textContent,'');
 assert.equal(x.get('knowledge-preview-result').hidden,true);
 await x.view();
 assert.match(x.get('knowledge-preview-status').textContent,/沒有有效/);
 assert.match(x.calls.at(-1).url,/category=second/);
});
test('權限拒絕或分類不符時保持隱藏',async()=>{
 const x=await setup([false,{category:'second',revision:2,question:'問',answer:'不可顯示'}]);
 await x.view();
 assert.match(x.get('knowledge-preview-status').textContent,/無法讀取/);
 assert.equal(x.get('knowledge-preview-result').hidden,true);
 await x.view();
 assert.equal(x.get('knowledge-preview-answer').textContent,'');
 assert.equal(x.get('knowledge-preview-result').hidden,true);
});

async function setupList(listResponse){
  const els=new Map(), calls=[];
  const get=id=>{if(!els.has(id)){const x=element();x.events={};x.addEventListener=(name,fn)=>{x.events[name]=fn};x.focus=()=>{x.focused=true};els.set(id,x)}return els.get(id)};
  await vm.runInNewContext(src,{Option:class{},document:{getElementById:get,createElement:element},fetch:async(url,options)=>{
    calls.push({url,options});return listResponse;
  }});
  return {get,calls};
}
test('空清單顯示客服快選，不建立資料',async()=>{
 const x=await setupList({ok:true,status:200,json:async()=>({topics:[]})});
 assert.match(x.get('support-status').textContent,/目前沒有未解答分類/);
 assert.equal(x.get('support-empty-help').hidden,false);
 assert.equal(x.get('support-filter-help').hidden,true);
 assert.equal(x.calls.length,1);
 assert.equal(x.calls[0].options.cache,'no-store');
});
test('篩選無結果可清除並恢復清單',async()=>{
 const x=await setupList({ok:true,status:200,json:async()=>({topics:[{category:'料理',review_state:'pending',occurrences:1}]})});
 x.get('support-search').value='不存在';
 x.get('support-search').events.input();
 assert.equal(x.get('support-empty-help').hidden,true);
 assert.equal(x.get('support-filter-help').hidden,false);
 x.get('support-clear').onclick();
 assert.equal(x.get('support-search').value,'');
 assert.equal(x.get('support-filter').value,'');
 assert.equal(x.get('support-filter-help').hidden,true);
 assert.equal(x.get('support-search').focused,true);
 assert.equal(x.get('support-topics').children.length,1);
 assert.equal(x.calls.length,1);
});
test('讀取失敗及無權限不當作空清單',async()=>{
 for(const response of [{ok:false,status:500},{ok:false,status:403},{ok:true,status:200,json:async()=>({topics:null})}]){
   const x=await setupList(response);
   assert.match(x.get('support-status').textContent,/無法讀取|有權限/);
   assert.equal(x.get('support-empty-help').hidden,true);
   assert.equal(x.get('support-filter-help').hidden,true);
 }
});
