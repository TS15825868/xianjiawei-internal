'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {parseMaintenanceArgs,definition,reconcile,MONITORS,validateMonitorSource}=require('./reconcile-monitors.cjs');
const sources=Object.fromEntries(MONITORS.map(file=>[file,JSON.parse(readFileSync(join(__dirname,'../docs/n8n',file),'utf8'))]));
const clone=value=>JSON.parse(JSON.stringify(value));
function validateMutated(file,mutate){
  const item=clone(sources[file]);mutate(item);
  assert.throws(()=>validateMonitorSource(file,item),/Read-only monitor source verification failed/);
}
test('all three currently approved public-GET monitor definitions are safe',()=>{
  for(const file of MONITORS)assert.equal(validateMonitorSource(file,sources[file]),true);
});
test('write-capable HTTP, unapproved hosts, outbound credentials, and new publish nodes all fail closed',()=>{
  const f=MONITORS[0];
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.method='POST'});
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.url='https://other.example.test/healthz'});
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('httpRequest')).credentials={httpHeaderAuth:{id:'fake'}}});
  validateMutated(f,s=>{s.nodes.push({id:randomUUID(),name:'send',type:'n8n-nodes-base.gmail',parameters:{}})});
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.sendBody=true});
});
test('GET webhook path, identity, and response mode cannot be changed silently',()=>{
  const f=MONITORS[0];
  validateMutated(f,s=>{s.id='other'});
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('webhook')).parameters.httpMethod='POST'});
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('webhook')).parameters.path='other'});
  validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('webhook')).parameters.responseMode='onReceived'});
});
test('Code node is restricted to local calculations, not env/secrets/network access',()=>{
  const f=MONITORS[1];
  for(const payload of ['return await fetch("https://bad.test");','return require("http");','return $env.SECRET;', 'return process.env;']){
    validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('code')).parameters.jsCode=payload});
  }
});
function exercise(change,{publishUpdates=true,publishedReadbackFails=false,transformExport,commandLog,beforeExport,beforePublish,exclusiveOfflineMaintenance=true}={}){
  const store=new Map(),commands=[],written=new Map();
  for(const file of MONITORS){
    const src=clone(sources[file]);
    const versionId=randomUUID();
    const active={active:true,isArchived:false,activeVersionId:versionId,versionId};
    store.set(src.id,{editor:{...clone(src),...active},published:{...clone(src),...active}});
  }
  if(change)change(store);
  const io={
    run(args){
      commands.push(args);
      commandLog?.push(args);
      const id=args.find(a=>a.startsWith('--id='))?.slice(5);
      if(args[0]==='export:workflow'){
        const item=store.get(id);
        if(!item)throw Error('mock missing monitor');
        if(publishedReadbackFails&&args.some(a=>a.endsWith('-verified.json')))throw Error('mock readback unavailable');
        const output=args.find(a=>a.startsWith('--output=')).slice(9);
        const published=args.includes('--published');
        beforeExport?.({args,id,output,published});
        const entries=[{...clone(published?item.published:item.editor),activeVersionId:item.editor.activeVersionId}];
        written.set(output,JSON.stringify(transformExport?transformExport({args,id,output,entries}):entries));
      }else if(args[0]==='publish:workflow'){
        const item=store.get(id);
        const target=args.find(a=>a.startsWith('--versionId='))?.slice(12);
        const version=clone(item.editor);
        beforePublish?.(item);
        if(publishUpdates){
          assert.equal(target,version.versionId);
          item.editor.activeVersionId=target;
          item.published={...version,activeVersionId:target};
        }
      }else throw Error('unexpected n8n CLI action '+args[0]);
    },
    read(p){return p.startsWith('/source/')?JSON.stringify(sources[p.slice('/source/'.length)]):written.get(p)},
    sourceDir:'/source',workDir:'/output',exclusiveOfflineMaintenance,log:()=>{}
  };
  reconcile(io);
  return {commands,store,written};
}
test('unchanged editor and published definitions never import or republish monitor',()=>{
  const {commands}=exercise();
  assert.equal(commands.length,MONITORS.length*2);
  assert.ok(commands.every(a=>a[0]==='export:workflow'));
});
test('a drifted editor requires manual repair and never imports or deactivates a monitor',()=>{
  const commands=[];
  assert.throws(()=>exercise(store=>{
    store.get(sources[MONITORS[2]].id).editor.nodes.find(n=>n.type.endsWith('code')).parameters.jsCode='return [{json:{ok:false}}]';
    const first=store.get(sources[MONITORS[0]].id);
    first.editor.versionId=randomUUID();
    first.published.nodes[0].name='old';
  },{commandLog:commands}),/Monitor editor differs from the approved source; manual repair required/);
  assert.ok(commands.every(a=>a[0]==='export:workflow'));
});
test('outdated published version is republished only for affected monitor',()=>{
  const {commands,store}=exercise(store=>{
    const id=sources[MONITORS[1]].id;
    store.get(id).editor.versionId=randomUUID();
    store.get(id).published.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.url='https://old.example.test';
  });
  assert.equal(commands.filter(a=>a[0]==='publish:workflow').length,1);
  const publishIndex=commands.findIndex(a=>a[0]==='publish:workflow'&&a.includes('--id='+sources[MONITORS[1]].id));
  assert.ok(publishIndex>=0);
  assert.ok(commands[publishIndex].includes('--versionId='+store.get(sources[MONITORS[1]].id).editor.versionId));
  assert.ok(commands.slice(0,publishIndex).every(args=>args[0]==='export:workflow'));
  assert.equal(publishIndex,MONITORS.length*2+2);
  assert.deepEqual(commands[publishIndex+1],[
    'export:workflow','--id='+sources[MONITORS[1]].id,'--published',
    '--output=/output/'+sources[MONITORS[1]].id+'-verified.json'
  ]);
});
test('successful publish command cannot mask an unchanged or unreadable active definition',()=>{
  const drift=store=>{const workflow=store.get(sources[MONITORS[1]].id);workflow.editor.versionId=randomUUID();workflow.published.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.url='https://old.example.test';};
  assert.throws(()=>exercise(drift,{publishUpdates:false}),/Published monitor verification failed: 03-product-ai-geo-audit\.json/);
  assert.throws(()=>exercise(drift,{publishedReadbackFails:true}),/Published monitor verification failed: 03-product-ai-geo-audit\.json/);
});
test('scoped export with extra initial entries fails closed rather than republishing',()=>{
  const commands=[];
  assert.throws(()=>exercise(null,{
    commandLog:commands,
    transformExport({args,entries}){return args.includes('--published')?[...entries,clone(entries[0])]:entries;}
  }),/Published monitor export could not be verified/);
  assert.ok(commands.every(args=>args[0]==='export:workflow'));
  commands.length=0;
  assert.throws(()=>exercise(null,{
    commandLog:commands,
    transformExport({args,entries}){return args.includes('--published')?[{...entries[0],id:'other'}]:entries;}
  }),/Published monitor identity mismatch/);
  assert.ok(commands.every(args=>args[0]==='export:workflow'));
});
test('post-maintenance readback rejects unrelated, extra or missing entries',()=>{
  const drift=store=>{const workflow=store.get(sources[MONITORS[1]].id);workflow.editor.versionId=randomUUID();workflow.published.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.url='https://old.example.test';};
  for(const rewrite of [
    entries=>[{...entries[0],id:'unrelated-workflow'}],
    entries=>[{...entries[0],name:'unrelated workflow'}],
    entries=>[{...entries[0],versionId:randomUUID()}],
    entries=>[{...entries[0],activeVersionId:randomUUID()}],
    entries=>[{...entries[0],isArchived:undefined}],
    entries=>[...entries,clone(entries[0])],
    ()=>[]
  ]) {
    assert.throws(()=>exercise(drift,{
      transformExport({output,entries}){return output.endsWith('-verified.json')?rewrite(entries):entries;}
    }),/Published monitor verification failed: 03-product-ai-geo-audit\.json/);
  }
});
test('an ambiguous late published export failure, corrupt result, or state mismatch prevents all writes',()=>{
  const setEarlyDrift=store=>{
    const early=store.get(sources[MONITORS[0]].id);
    early.editor.versionId=randomUUID();
    early.published.nodes[0].name='stale';
  };
  const third=sources[MONITORS[2]].id;
  for(const fixture of [
    {beforeExport({id,published}){if(id===third&&published)throw Error('temporary database timeout');}},
    {transformExport({id,args,entries}){return id===third&&args.includes('--published')?[]:entries;}},
    {transformExport({id,args,entries}){return id===third&&args.includes('--published')?[{...entries[0],activeVersionId:randomUUID()}]:entries;}},
    {transformExport({id,args,entries}){return id===third&&args.includes('--published')?[{...entries[0],nodes:null}]:entries;}}
  ]){
    const commands=[];
    assert.throws(()=>exercise(setEarlyDrift,{...fixture,commandLog:commands}),/Published monitor (?:export could not be verified|version cannot be confirmed); left unchanged: 04-/);
    assert.equal(commands.length,MONITORS.length*2);
    assert.ok(commands.every(args=>args[0]==='export:workflow'));
  }
});
test('a confirmed paused monitor is never reactivated',()=>{
  const commands=[];
  assert.throws(()=>exercise(store=>{
    const workflow=store.get(sources[MONITORS[0]].id);
    workflow.editor.active=false;
    workflow.editor.activeVersionId=null;
  },{commandLog:commands}),/Monitor is not published; left unchanged/);
  assert.equal(commands.length,1);
  assert.ok(commands.every(args=>args[0]==='export:workflow'));
});
test('explicit exact CLI maintenance flag is the only opt-in to writes',()=>{
  assert.equal(parseMaintenanceArgs([]),false);
  assert.equal(parseMaintenanceArgs(['--exclusive-offline-maintenance']),true);
  for(const args of [['--publish'],['--exclusive-offline-maintenance','--publish'],['--exclusive-offline-maintenance=true']]){
    assert.throws(()=>parseMaintenanceArgs(args),/Expected no arguments for check-only/);
  }
  const {commands}=exercise(store=>{
    const item=store.get(sources[MONITORS[0]].id);
    item.editor.versionId=randomUUID();
    item.published.nodes[0].name='old';
  },{exclusiveOfflineMaintenance:false});
  assert.equal(commands.length,MONITORS.length*2);
  assert.ok(commands.every(args=>args[0]==='export:workflow'));
  const files=Object.fromEntries(MONITORS.map(file=>[file,clone(sources[file])]));
  const version=randomUUID();
  const logs=[];
  let output;
  reconcile({
    run(args){
      assert.equal(args[0],'export:workflow');
      const item=clone(Object.values(files).find(f=>args.includes('--id='+f.id)));
      if(args.includes('--published'))item.nodes[0].name='stored older definition';
      output=JSON.stringify([{...item,active:true,isArchived:false,versionId:version,activeVersionId:version}]);
    },
    read(p){return p.startsWith('/source/')?JSON.stringify(files[p.slice('/source/'.length)]):output},
    sourceDir:'/source',workDir:'/output',log:msg=>logs.push(msg)
  });
  assert.equal(logs.length,MONITORS.length);
  assert.ok(logs.every(msg=>msg.startsWith('Check only;')));
});
test('last-moment paused, edited, re-published or unreadable snapshot never writes that monitor',()=>{
  const first=sources[MONITORS[0]].id;
  const makeDrift=store=>{
    const item=store.get(first);
    item.editor.versionId=randomUUID();
    item.published.nodes[0].name='old';
  };
  for(const fixture of [
    {transformExport({output,entries}){return output.endsWith('-prepublish-editor.json')?[{...entries[0],active:false,activeVersionId:null}]:entries;}},
    {transformExport({output,entries}){return output.endsWith('-prepublish-editor.json')?[{...entries[0],versionId:randomUUID()}]:entries;}},
    {transformExport({output,entries}){return output.endsWith('-prepublish-active.json')?[{...entries[0],activeVersionId:randomUUID()}]:entries;}},
    {beforeExport({output}){if(output.endsWith('-prepublish-active.json'))throw Error('temporary timeout');}}
  ]){
    const commands=[];
    assert.throws(()=>exercise(makeDrift,{...fixture,commandLog:commands}),/Pre-publish monitor state changed or unavailable; left unchanged/);
    assert.ok(commands.every(args=>args[0]==='export:workflow'));
  }
});
test('a concurrent edit cannot substitute an unapproved version for the approved one',()=>{
  const id=sources[MONITORS[0]].id;
  let target;
  const {store}=exercise(items=>{
    const item=items.get(id);
    target=item.editor.versionId=randomUUID();
    item.published.nodes[0].name='stale';
  },{beforePublish(item){item.editor.versionId=randomUUID();item.editor.nodes[0].name='unreviewed edit';}});
  assert.equal(store.get(id).published.versionId,target);
  assert.notEqual(store.get(id).editor.versionId,target);
  assert.equal(definition(store.get(id).published),definition(sources[MONITORS[0]]));
});
test('invalid later monitor definition blocks all subprocesses and all partial writes',()=>{
  const bad=clone(sources[MONITORS[2]]);
  bad.nodes.find(n=>n.type.endsWith('httpRequest')).parameters.method='POST';
  let called=0;
  assert.throws(()=>reconcile({
    run(){called++},
    read(p){return JSON.stringify(p.endsWith(MONITORS[2])?bad:sources[MONITORS.find(x=>p.endsWith(x))])},
    write(){called++},
    sourceDir:'/source',workDir:'/output',log:()=>{}
  }),/Read-only monitor source verification failed/);
  assert.equal(called,0);
});

test('monitor topology cannot bypass public GETs, disconnect checks, fork or cycle',()=>{
 const f=MONITORS[2];
 validateMutated(f,s=>{delete s.connections['外部排程觸發']});
 validateMutated(f,s=>{s.connections['外部排程觸發'].main[0][0].node='總體判斷'});
 validateMutated(f,s=>{s.connections['讀 LINE OA healthz'].main[0][0].node='讀 LINE OA healthz'});
 validateMutated(f,s=>{s.connections['外部排程觸發'].main[0][0].index=1});
 validateMutated(f,s=>{s.connections['外部排程觸發'].main[0].push({node:'正常結束',type:'main',index:0})});
});
test('monitor Code nodes cannot access n8n variables, secrets or network helpers',()=>{
 const f=MONITORS[1];
 for(const payload of [
  'return $vars.SECRET;', 'return $secrets.apiKey;',
  'return $getWorkflowStaticData("global");',
  'return $helpers.httpRequest({url:"https://example.com"});',
  'return this.helpers.httpRequest({url:"https://example.com"});',
  'return new WebSocket("wss://example.com");'
 ])validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('code')).parameters.jsCode=payload});
});

test('npm postinstall only validates monitor sources; operational reconciliation stays explicit',()=>{
  const pkg=JSON.parse(readFileSync(join(__dirname,'package.json'),'utf8'));
  assert.equal(pkg.scripts.postinstall,'node verify-monitor-sources.cjs');
  assert.equal(pkg.scripts['reconcile:monitors'],'node reconcile-monitors.cjs');
  const script=readFileSync(join(__dirname,'verify-monitor-sources.cjs'),'utf8');
  assert.match(script,/validateMonitorSource\(file,json\)/);
  assert.doesNotMatch(script,/spawnSync|execSync|import:workflow|publish:workflow|\.query\(|connect\(/);
  assert.equal(require('./verify-monitor-sources.cjs').verify(),3);
});

test('approved Code-node source is pinned by SHA-256 against computed-property escapes',()=>{
 const f=MONITORS[1];
 // These evade the earlier word-based denylist, but must never be imported
 // or published by a build-only reconciler.
 validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('code')).parameters.jsCode=
  "return ({})['con'+'structor']['con'+'structor']('return pro'+'cess')();"});
 validateMutated(f,s=>{s.nodes.find(n=>n.type.endsWith('code')).parameters.jsCode=
  'return [{json:{ok:true}}];'});
});
test('swapping approved Code programs between monitor nodes is not allowed',()=>{
 const f=MONITORS[0];
 validateMutated(f,s=>{
  const nodes=s.nodes.filter(n=>n.type.endsWith('code'));
  [nodes[0].parameters.jsCode,nodes[1].parameters.jsCode]=
   [nodes[1].parameters.jsCode,nodes[0].parameters.jsCode];
 });
});
