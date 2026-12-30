import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createContext, runInContext} from 'node:vm';

const window={addEventListener(){}};
window.window=window;
const ctx=createContext(window);
const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
runInContext(source('../assets/js/customer-growth-core.js'),ctx);
runInContext(source('../assets/js/internal-app.js').replace(/\ninit\(\);\s*$/,'\n'),ctx);

test('uses only eligible Taipei-day followups and escapes customer-entered text',()=>{
  const customer={contact_permission:'normal',contact_permission_evidence:'mock',preferred_channel:'LINE OA',lifecycle_stage:'contacted',next_follow_up_date:'2026-12-19'};
  const rows=[
    {...customer,id:'1',name:'到期試喝',lifecycle_stage:'trial',next_action:'<img src=x>'},
    {...customer,id:'2',name:'逾期商家',customer_type:'B2B',next_follow_up_date:'2026-12-18'},
    {...customer,id:'3',name:'未來客戶',next_follow_up_date:'2026-12-20'},
    {...customer,id:'4',name:'只回客戶',contact_permission:'reply_only'},
    {...customer,id:'5',name:'缺同意客戶',contact_permission_evidence:''},
    {...customer,id:'6',name:'回購客戶',lifecycle_stage:'repeat',confirmed_purchase_date:'2026-12-09',confirmed_purchase_reference:'TEST',repurchase_interval_days:'10'}
  ];
  const html=window.followupView(rows,'2026-12-19');
  assert.match(html,/到期試喝/);
  assert.match(html,/逾期商家[\s\S]*已逾期/);
  assert.doesNotMatch(html,/未來客戶|只回客戶|缺同意客戶|<img src=x>/);
  assert.match(html,/&lt;img src=x&gt;/);
  assert.equal(html.match(/回購客戶/g).length,1);
  assert.match(html,/href="\/business-inquiries.html"/);
});

test('ERP separates a failed follow-up read from an empty one and preserves shortcuts',async()=>{
  const output={isConnected:true,textContent:'',innerHTML:'',className:''};
  const app={innerHTML:''};
  const header={textContent:'',style:{}};
  window.document={querySelector:selector=>({'#app':app,'#followupList':output,'#connectionState':header})[selector]};
  window.location={hash:'#followup'};
  runInContext("nav=()=>{}; loading=()=>{}; api=async ()=>{throw new Error('HTTP 503')};",ctx);
  await window.render();
  assert.equal(header.textContent,'跟進資料讀取失敗');
  assert.match(output.textContent,/不代表沒有待辦/);
  assert.match(app.innerHTML,/line-support.html/);
  assert.match(app.innerHTML,/social-support.html/);

  runInContext('api=async ()=>[];',ctx);
  await window.render();
  assert.equal(header.textContent,'D1 雲端已連線');
  assert.match(output.innerHTML,/目前沒有已記錄的到期提醒/);
  assert.equal(header.style.color,'');
});

function delayedErp(hash='#products',role='reader'){
  const nodes=new Map(),requests=[],events={};
  const node=key=>{
    if(!nodes.has(key))nodes.set(key,{style:{},value:'',innerHTML:'',textContent:'',handlers:{},dataset:{},isConnected:true,classList:{remove(){}},setAttribute(){},addEventListener(type,fn){this.handlers[type]=fn;},insertAdjacentHTML(_,value){this.innerHTML+=value;}});
    return nodes.get(key);
  };
  const sandbox=createContext({
    window:{addEventListener(type,fn){events[type]=fn;}},location:{hash},
    FormData,AbortController,Response,setTimeout,clearTimeout,console,
    XJWCustomerGrowth:{fields:{},summarize:(rows)=>({due:rows,repurchaseDue:[]})},
    document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){},createElement:()=>node('new'),body:{classList:{remove(){}},appendChild(){}}},
    fetch(url,options){
      if(url==='/api/me')return Promise.resolve(Response.json({role}));
      return new Promise((resolve,reject)=>requests.push({url,method:options.method||'GET',resolve:data=>resolve(Response.json(data)),reject}));
    }
  });
  runInContext(source('../assets/js/internal-app.js'),sandbox);
  const settle=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
  const navigate=async route=>{sandbox.location.hash='#'+route;events.hashchange();await settle();};
  const get=(url,index=0)=>{const list=requests.filter(request=>request.url==='/api'+url);assert.ok(list[index],url);return list[index];};
  const items=()=>Array.from(runInContext('state.items.map(item=>item.id)',sandbox));
  return {node,requests,settle,navigate,get,items};
}
const fixture=id=>({items:[{id,name:id,quantity:1,next_follow_up_date:'2026-12-19'}]});

test('fast ERP module navigation ignores old records and only renders the visible route',async()=>{
  const erp=delayedErp();
  await erp.settle();
  await erp.navigate('inventory');
  erp.get('/modules/inventory').resolve(fixture('inventory-current'));
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/庫存中心/);
  assert.deepEqual(erp.items(),['inventory-current']);
  erp.get('/modules/products').resolve(fixture('product-old'));
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/庫存中心/);
  assert.doesNotMatch(erp.node('#app').innerHTML,/product-old/);
  assert.deepEqual(erp.items(),['inventory-current']);
  assert.ok(erp.requests.every(request=>request.method==='GET'));
});

test('same-route ERP refresh ignores slower old result and clears previous actionable records while loading',async()=>{
  const erp=delayedErp();
  await erp.settle();
  await erp.navigate('products');
  erp.get('/modules/products',1).resolve(fixture('product-new'));
  await erp.settle();
  erp.get('/modules/products',0).resolve(fixture('product-old'));
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/product-new/);
  assert.deepEqual(erp.items(),['product-new']);
  await erp.navigate('inventory');
  assert.deepEqual(erp.items(),[]);
  assert.match(erp.node('#app').innerHTML,/資料載入中/);
  assert.equal(erp.node('#connectionState').textContent,'資料讀取中…');
  erp.get('/modules/inventory').resolve(fixture('inventory-new'));
  await erp.settle();
  assert.deepEqual(erp.items(),['inventory-new']);
});

test('a previous ERP request failure cannot replace the current view or connection state; current failure still retries',async()=>{
  const erp=delayedErp('#platforms');
  await erp.settle();
  await erp.navigate('inventory');
  erp.get('/modules/inventory').resolve(fixture('inventory-current'));
  await erp.settle();
  erp.get('/platform-authorization').reject(new Error('old failed'));
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/inventory-current/);
  assert.equal(erp.node('#connectionState').textContent,'D1 雲端已連線');
  await erp.navigate('settings');
  erp.get('/settings').reject(new Error('current failed'));
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/current failed/);
  assert.equal(erp.node('#connectionState').textContent,'連線失敗');
  erp.node('#retryButton').handlers.click();
  await erp.settle();
  erp.get('/settings',1).resolve({settings:{mode:'test'}});
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/系統設定/);
  assert.equal(erp.node('#connectionState').textContent,'D1 雲端已連線');
});

test('a stale dashboard does not start follow-on read requests or append to a new route',async()=>{
  const erp=delayedErp('#dashboard','owner');
  await erp.settle();
  await erp.navigate('inventory');
  erp.get('/modules/inventory').resolve(fixture('inventory-current'));
  await erp.settle();
  erp.get('/overview').resolve({posts:{},modules:{}});
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/inventory-current/);
  assert.deepEqual(erp.requests.map(r=>r.url),['/api/overview','/api/modules/inventory']);
});

test('stale dashboard supplemental reads cannot append an error or initiate further reads after leaving and reopening dashboard',async()=>{
  const erp=delayedErp('#dashboard','owner');
  await erp.settle();
  erp.get('/overview').resolve({posts:{},modules:{}});
  await erp.settle();
  await erp.navigate('inventory');
  await erp.navigate('dashboard');
  erp.get('/overview',1).resolve({posts:{},modules:{}});
  await erp.settle();
  erp.get('/acquisition-data-readiness',0).reject(new Error('old failed'));
  await erp.settle();
  assert.doesNotMatch(erp.node('#app').innerHTML,/正式資料來源核對暫無法讀取/);
  assert.equal(erp.requests.filter(r=>r.url==='/api/modules/customers').length,0);
  erp.get('/modules/inventory').resolve(fixture('inventory-old'));
  await erp.settle();
  assert.match(erp.node('#app').innerHTML,/營運|待審貼文/);
  erp.get('/acquisition-data-readiness',1).resolve({ok:false});
  await erp.settle();
  erp.get('/modules/customers').resolve({items:[]});
  await erp.settle();
  assert.equal(erp.requests.filter(r=>r.url==='/api/modules/customers').length,1);
  assert.match(erp.node('#app').innerHTML,/正式資料來源核對暫無法讀取/);
  assert.ok(erp.requests.every(request=>request.method==='GET'));
});

test('same-route follow-up refresh ignores old data and stale errors even if output remains connected',async()=>{
  const erp=delayedErp('#followup');
  await erp.settle();
  await erp.navigate('followup');
  erp.get('/modules/customers',1).resolve(fixture('followup-current'));
  await erp.settle();
  assert.match(erp.node('#followupList').innerHTML,/followup-current/);
  erp.get('/modules/customers',0).resolve(fixture('followup-old'));
  await erp.settle();
  assert.match(erp.node('#followupList').innerHTML,/followup-current/);
  assert.deepEqual(erp.items(),['followup-current']);
  await erp.navigate('followup');
  await erp.navigate('followup');
  erp.get('/modules/customers',3).resolve(fixture('followup-new'));
  await erp.settle();
  erp.get('/modules/customers',2).reject(new Error('old failed'));
  await erp.settle();
  assert.match(erp.node('#followupList').innerHTML,/followup-new/);
  assert.equal(erp.node('#connectionState').textContent,'D1 雲端已連線');
});
