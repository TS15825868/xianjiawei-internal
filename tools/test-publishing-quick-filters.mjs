import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html=readFileSync(new URL('../publishing.html',import.meta.url),'utf8');
const source=readFileSync(new URL('../assets/js/publishing-app-v2.js',import.meta.url),'utf8');

test('publishing quick filters use real status values, and missing media is scoped to loaded posts',async()=>{
  const statusButtons=['pending_review','scheduled','failed'].map(status=>({
    dataset:{filterStatus:status},attrs:{},setAttribute(key,value){this.attrs[key]=value;}
  }));
  for(const b of statusButtons)assert.ok(html.includes(`data-filter-status="${b.dataset.filterStatus}" aria-pressed="false"`));
  assert.match(html,/缺素材（已載入）/);
  const missing={disabled:true,attrs:{},setAttribute(key,value){this.attrs[key]=value;}};
  const note={textContent:''},root={dataset:{},innerHTML:'',querySelectorAll:()=>[]};
  const drop={value:'all',addEventListener(){}},search={value:'',addEventListener(){}};
  const filters={querySelectorAll:()=>statusButtons,querySelector:q=>q==='[data-filter-missing-media]'?missing:null};
  const map={'#postQuickFilters':filters,'#postFilterResult':note,'#listRoot':root,'#statusFilter':drop,'#searchInput':search};
  const listeners={};
  const document={
    readyState:'loading',querySelector:q=>map[q]||null,querySelectorAll:()=>[],
    addEventListener:(n,fn)=>{listeners[n]=fn;},dispatchEvent(){}
  };
  const ctx=vm.createContext({document,window:{},URLSearchParams,requestAnimationFrame:()=>0,CustomEvent:function(){}});
  vm.runInContext(source+'\n;globalThis.t={state,renderList,renderQuickFilters,hasAttachedMedia,bind,queryPath};load=async()=>{globalThis.loads=(globalThis.loads||0)+1};',ctx);
  const {state,renderList,renderQuickFilters,hasAttachedMedia,bind,queryPath}=ctx.t;
  renderQuickFilters();
  assert.equal(missing.disabled,true);
  assert.equal(hasAttachedMedia({video_url:'https://test.invalid/a.mp4'}),true);
  assert.equal(hasAttachedMedia({media_set:[{url:'https://test.invalid/a.jpg'}]}),true);
  assert.equal(hasAttachedMedia({image_url:' ',media_set:[{}]}),false);
  state.items=[{id:'a',title:'完整素材',status:'pending_review',image_url:'https://test.invalid/a.jpg'}];
  state.total=7;
  state.listLoaded=true;
  renderList();
  assert.equal(missing.disabled,false);
  bind();

  const click=(selector,button)=>listeners.click({target:{closest:q=>q===selector?button:null}});
  click('[data-filter-missing-media]',missing);
  assert.equal(missing.attrs['aria-pressed'],'true');
  assert.match(root.innerHTML,/已載入的貼文沒有缺素材/);
  assert.match(root.innerHTML,/data-load-more/);
  assert.match(note.textContent,/1／7 篇，其中 0 篇/);
  assert.equal(ctx.loads,undefined,'local media filter does not query D1');
  state.items.push({id:'b',title:'需要補素材',status:'pending_review'});
  renderList();
  assert.match(root.innerHTML,/需要補素材/);
  assert.doesNotMatch(root.innerHTML,/完整素材/);
  assert.match(note.textContent,/2／7 篇，其中 1 篇/);

  search.value='萬華';
  click('[data-filter-status]',statusButtons[1]);
  assert.equal(drop.value,'scheduled');
  assert.equal(statusButtons[1].attrs['aria-pressed'],'true');
  const params=new URLSearchParams(queryPath().split('?')[1]);
  assert.equal(params.get('status'),'scheduled');
  assert.equal(params.get('q'),'萬華');
  assert.equal(ctx.loads,1);
});
