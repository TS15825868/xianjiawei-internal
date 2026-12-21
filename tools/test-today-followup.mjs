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
