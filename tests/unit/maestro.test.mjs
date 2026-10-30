import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {importTypeScript} from '../support/import-typescript.mjs';

test('Maestro persists only the chat choice, and protocol rejects unbound navigation shapes', async () => {
  const {restoreChatState, createDraftChatState} = await importTypeScript('src/modules/chat/chat-state.ts');
  const settings = {panelId:'same-panel',agentId:'same-main',maestroMode:true,model:'fixed',fastMode:false,agentPermissions:{main:'workspace-write'},role:'main'};
  const restored = restoreChatState(settings);
  assert.equal(restored.maestroMode,true);
  assert.equal(restored.agentId,'same-main');
  assert.deepEqual(restored.agentPermissions,settings.agentPermissions);
  assert.equal(createDraftChatState(settings).maestroMode,false);
  const {parseClientMessage} = await importTypeScript('src/protocol/validator.ts');
  assert.equal(parseClientMessage({type:'composer.settings',fastMode:false,goalMode:false,maestroMode:'true'}),undefined);
  const request={type:'project.task.open',workflowId:'flow-one',taskId:'task-one',target:'records'};
  assert.deepEqual(parseClientMessage(request),request);
  assert.equal(parseClientMessage({...request,workflowId:'../escape'}),undefined);
  // A rework names the ended task by IDs only and cannot also aim at a running loop or run.
  const rework={type:'worker.command',agentId:'worker-a',text:'Redo',commandId:'cmd-00000001',rework:{workflowId:'flow-one',taskId:'task-one'}};
  assert.deepEqual(parseClientMessage({...rework,rework:{...rework.rework,extra:true}}),rework);
  assert.equal(parseClientMessage({...rework,rework:{workflowId:'../escape',taskId:'task-one'}}),undefined);
  assert.equal(parseClientMessage({...rework,loopId:'loop-a'}),undefined);
  assert.equal(parseClientMessage({...rework,rework:'flow-one/task-one'}),undefined);
  // A handoff names the loop, a model identifier and a non-empty reason; supervision and model reads carry nothing.
  const handoff={type:'worker.handoff',agentId:'worker-a',loopId:'loop-a',toModel:'antigravity/gemini-3-pro',reason:' limit '};
  assert.deepEqual(parseClientMessage(handoff),{...handoff,reason:'limit'});
  for (const bad of [{toModel:'model; rm -rf'},{toModel:''},{reason:'  '},{reason:'x'.repeat(2001)},{loopId:'../x'}]) assert.equal(parseClientMessage({...handoff,...bad}),undefined);
  assert.deepEqual(parseClientMessage({type:'control.view.open',view:'dashboard'}),{type:'control.view.open',view:'dashboard'});
  assert.equal(parseClientMessage({type:'control.view.open',view:'usage'}),undefined);
  assert.deepEqual(parseClientMessage({type:'supervision.request',extra:1}),{type:'supervision.request'});
  assert.deepEqual(parseClientMessage({type:'handoff.models.request'}),{type:'handoff.models.request'});
});

test('control center distinguishes actual completion receipts, decisions, blocked inputs and legacy unknowns', async () => {
  const context={};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const status=context.AgentFactoryChat.maestroStatus;
  assert.equal(status({status:'completed'},{workStatus:'completed'}),'unknown');
  assert.equal(status({status:'completed'},{runs:[{role:'work',status:'completed',receipt:{outcome:'completed'}}]}),'completed');
  assert.equal(status({status:'needs-human-decision'},{workStatus:'blocked'}),'decision');
  assert.equal(status({status:'active'},{workStatus:'pending',allocation:{dependencies:[{confirmed:false}]}}),'blocked');
  assert.equal(status({status:'active'},{workStatus:'pending'}),'waiting');
  assert.equal(status({status:'active'},{workStatus:'running'}),'running');
  assert.equal(status({status:'active'},{workStatus:'completed',runs:[{role:'work',receipt:{outcome:'completed'}}]}),'completed');
  // Work ended and its requested Verification is still open: the task sits in the check column, not with running work.
  assert.equal(status({status:'active'},{workStatus:'completed',verificationStatus:'running',runs:[{role:'work',receipt:{outcome:'completed'}}]}),'verifying');
  assert.equal(status({status:'active'},{workStatus:'verifying'}),'verifying');
  assert.equal(status({status:'runtime-error'},{workStatus:'pending'}),'failed');
  assert.equal(status({status:'failed'},{workStatus:'completed',runs:[{role:'work',receipt:{outcome:'completed'}}]}),'completed','A later loop failure cannot rewrite a completed predecessor');
});

// Exercise the window boundary without creating a runtime session or using real user records.
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const nodeRequire = createRequire(import.meta.url);
const centerBundle = await build({ entryPoints: ['src/infrastructure/vscode/windows/control-center-window.ts'], bundle:true, write:false, platform:'node', format:'cjs', external:['vscode'] });
function editorFixture({ supported = true, web = false, active = true, moveError = false, read, orderStore, notes } = {}) {
  const panels = [], moves = [], actions = [], reads = [], timers = [];
  const groupListeners=new Set(), tabListeners=new Set();
  const mainGroup={tabs:[],viewColumn:1};const tabGroups={all:[mainGroup],
    onDidChangeTabGroups(listener){groupListeners.add(listener);return {dispose(){groupListeners.delete(listener);}};},
    onDidChangeTabs(listener){tabListeners.add(listener);return {dispose(){tabListeners.delete(listener);}};}};
  class TabInputWebview {constructor(viewType){this.viewType=viewType;}}

  const makePanel = (type, title, column) => {
    const disposeHandlers = new Set(), viewHandlers = new Set();
    let receive;
    const panel = { type, viewType:type, title, column, active, disposed:false, reveals:0, messages:[],
      reveal() { this.reveals++; this.active = true; for (const listener of viewHandlers) listener({webviewPanel:this}); },
      dispose() { if (this.disposed) return; this.disposed=true; for (const group of tabGroups.all) group.tabs=group.tabs.filter(tab=>tab.input.viewType!==this.viewType); for(const listener of [...disposeHandlers]) listener(); },
      onDidDispose(listener) { disposeHandlers.add(listener); return {dispose(){disposeHandlers.delete(listener);}}; },
      onDidChangeViewState(listener) { viewHandlers.add(listener); return {dispose(){viewHandlers.delete(listener);}}; },
      webview: { onDidReceiveMessage(listener) { receive=listener; return {dispose(){receive=undefined;}}; },
        postMessage(message) { panel.messages.push(message); return Promise.resolve(true); } },
      send(message) { receive?.(message); } };
    mainGroup.tabs.push({input:new TabInputWebview(type)});panels.push(panel); return panel;
  };
  const prompts=[], documents=[];let answer;
  const vscode = { TabInputWebview, UIKind:{Web:2}, env:{uiKind:web?2:1}, ViewColumn:{Active:-1,Beside:-2},
    window:{createWebviewPanel:makePanel,tabGroups,async showWarningMessage(text,options,...items){prompts.push({text,options,items});return answer===undefined?items[0]:answer;},async showTextDocument(document){documents.push(document.fsPath);}},
    workspace:{async openTextDocument(uri){return uri;}}, Uri:{file:path=>({fsPath:path})},
    commands:{async getCommands(){return supported?['workbench.action.moveEditorToNewWindow']:[];},
      async executeCommand(command){
        moves.push(command);if(moveError)throw new Error('Fixture window failure');
        const panel=panels.at(-1), index=mainGroup.tabs.findIndex(tab=>tab.input.viewType===panel.viewType);
        const group={tabs:[mainGroup.tabs.splice(index,1)[0]],viewColumn:tabGroups.all.length+1};tabGroups.all.push(group);
        for(const listener of groupListeners)listener({closed:[],opened:[group],changed:[]});
        for(const listener of tabListeners)listener({opened:group.tabs,closed:[],changed:[]});
      }} };
  const module = {exports:{}};
  runInNewContext(centerBundle.outputFiles[0].text,{ module,exports:module.exports, Buffer, console, process, setTimeout, clearTimeout,
    setInterval(callback){const timer={callback,unref(){}};timers.push(timer);return timer;},
    clearInterval(timer){timer.cleared=true;}, require:name=>name==='vscode'?vscode:nodeRequire(name) });
  const windows = new module.exports.ControlCenterWindows({localResourceRoots:[],async render(_webview,name){assert.equal(name,'control-center.html');return '<html>Center</html>'; }},
    async root=>{reads.push(root);return read?read(root):[{id:root,tasks:[]}];},async(root,message)=>{actions.push({root,message});},undefined,undefined,undefined,orderStore,undefined,undefined,notes);
  return {windows,panels,moves,actions,reads,timers,prompts,documents,answer:value=>{answer=value;},
    moveTab(){const group={tabs:mainGroup.tabs.splice(0),viewColumn:2};tabGroups.all=[group];
      for(const listener of groupListeners)listener({closed:[mainGroup],opened:[group],changed:[]});}};
}
const settle = () => new Promise(resolve=>setImmediate(resolve));

test('conductor folds persist per project across tab closure and restart, including rapid toggles', async () => {
  const json = value => JSON.parse(JSON.stringify(value));
  const {parseClientMessage} = await importTypeScript('src/protocol/validator.ts');
  const id = JSON.stringify(['agent', 'main-a']), second = JSON.stringify(['agent', 'main-b']);
  const message = ids => ({type:'control.flow.collapsed',ids});
  assert.deepEqual(parseClientMessage(message([id])), message([id]));
  assert.deepEqual(parseClientMessage(message([])), message([]));
  for (const ids of [undefined, '', [1], [''], [id,id], ['x'.repeat(4097)], ['bad\0id']]) {
    assert.equal(parseClientMessage(message(ids)), undefined);
  }
  const key = 'agentFactory.controlCenter.flowCollapsed', values = new Map();
  let fail = false;
  const orderStore = {get:key=>values.get(key),async update(key,value) {
    await settle();
    if (fail) throw new Error('Fixture folding storage failure');
    values.set(key,structuredClone(value));
  }};
  const f = editorFixture({orderStore});
  await f.windows.open('/projects/A',undefined,'flow'); const first=f.panels.at(-1); first.send({type:'client.ready'});
  await f.windows.open('/projects/B',undefined,'flow'); const other=f.panels.at(-1); other.send({type:'client.ready'});
  await settle(); await settle();
  assert.deepEqual(json(first.messages.find(m=>m.type==='control.center.project').flowCollapsed),[]);
  first.send(message([id])); first.send(message([])); first.send(message([id,second])); other.send(message([second]));
  await f.windows.orderWrite;
  assert.deepEqual(json(values.get(key)),{'/projects/A':[id,second],'/projects/B':[second]});
  first.dispose();
  await f.windows.open('/projects/A',undefined,'flow'); const reopened=f.panels.at(-1); reopened.send({type:'client.ready'});
  await settle(); await settle();
  assert.deepEqual(json(reopened.messages.find(m=>m.type==='control.center.project').flowCollapsed),[id,second]);
  reopened.send(message([])); await f.windows.orderWrite;
  fail=true; reopened.send(message([id])); await f.windows.orderWrite; await settle();
  assert.deepEqual(json(values.get(key)),{'/projects/A':[],'/projects/B':[second]},'A failed save keeps the last persisted preference');
  assert.ok(reopened.messages.some(m=>JSON.stringify(m).includes('Fixture folding storage failure')));
  assert.deepEqual(f.actions,[],'Folding never triggers a runtime task'); f.windows.dispose();
  const restored = editorFixture({orderStore});
  await restored.windows.open('/projects/B',undefined,'flow'); const panel=restored.panels.at(-1); panel.send({type:'client.ready'});
  await settle(); await settle();
  assert.deepEqual(json(panel.messages.find(m=>m.type==='control.center.project').flowCollapsed),[second]);
  restored.windows.dispose();
});

test('document tree preferences persist per project across closure and restart, with validated serialized saves', async () => {
  const json = value => JSON.parse(JSON.stringify(value));
  const {parseClientMessage} = await importTypeScript('src/protocol/validator.ts');
  const tree = {type:'docs.tree.state',expanded:['d:plugin:skills/agent'],collapsed:['g:codex:codex'],scope:'global'};
  assert.deepEqual(parseClientMessage(tree),tree);
  for (const bad of [{expanded:[1]},{expanded:['']},{expanded:['x'.repeat(4097)]},{expanded:['bad\0key']},
    {expanded:['same','same']},{collapsed:tree.expanded},{collapsed:null},{scope:'other'}]) {
    assert.equal(parseClientMessage({...tree,...bad}),undefined);
  }
  const key='agentFactory.controlCenter.docsTree', values=new Map();
  let fail=false;
  const orderStore={get:key=>values.get(key),async update(key,value){
    await settle(); if(fail)throw new Error('Fixture document storage failure');
    values.set(key,structuredClone(value));
  }};
  const f=editorFixture({orderStore});
  await f.windows.open('/projects/A',undefined,'docs'); const first=f.panels.at(-1);
  first.send({type:'client.ready'}); await settle(); await settle();
  assert.equal(first.messages.some(m=>m.type==='docs.tree.state'),false,'An unsaved tree keeps existing webview preferences');
  first.send(tree); first.send({...tree,expanded:[]}); first.send(tree);
  first.dispose();
  await f.windows.open('/projects/A',undefined,'docs'); const reopened=f.panels.at(-1);
  reopened.send({type:'client.ready'}); await f.windows.orderWrite; await settle();
  assert.deepEqual(json(reopened.messages.find(m=>m.type==='docs.tree.state')),tree,'Reopening waits for pending saves');
  await f.windows.open('/projects/B',undefined,'docs'); const other=f.panels.at(-1);
  const empty={type:'docs.tree.state',expanded:[],collapsed:[],scope:'project'};
  other.send(empty); await f.windows.orderWrite;
  assert.deepEqual(json(values.get(key)),{
    '/projects/A':{expanded:tree.expanded,collapsed:tree.collapsed,scope:'global'},
    '/projects/B':{expanded:[],collapsed:[],scope:'project'}
  });
  fail=true; reopened.send(empty); await f.windows.orderWrite; await settle();
  assert.equal(values.get(key)['/projects/A'].scope,'global','A failed save keeps the last persisted preference');
  assert.ok(reopened.messages.some(m=>JSON.stringify(m).includes('Fixture document storage failure')));
  assert.deepEqual(f.actions,[],'Document preferences never trigger runtime tasks'); f.windows.dispose();
  const restored=editorFixture({orderStore});
  await restored.windows.open('/projects/A',undefined,'docs'); const panel=restored.panels.at(-1);
  panel.send({type:'client.ready'}); await settle(); await settle();
  assert.deepEqual(json(panel.messages.find(m=>m.type==='docs.tree.state')),tree);
  restored.windows.dispose();
});

test('control center receives live message paths, preserves project boundaries and restores cached evidence without execution', async () => {
  const values = new Map();
  const orderStore = { get: key => values.get(key), async update(key, value) { values.set(key, JSON.parse(JSON.stringify(value))); } };
  const f = editorFixture({ orderStore });
  const route = { messageId: 'm1', producer: 'p', revision: 1, status: 'completed', agentId: 'main-a', request: 'Input' };
  f.windows.recordFlow('/projects/A', 'chat-a', 'A', { route });
  f.windows.recordFlow('/projects/B', 'chat-b', 'B', { route: { ...route, messageId: 'secret-other-project' } });
  await f.windows.showFlow('/projects/A', 'chat-a', 'm1');
  const panel = f.panels[0]; panel.send({ type: 'client.ready' }); await settle();
  const snapshot = panel.messages.find(message => message.type === 'control.flow.snapshot');
  assert.equal(snapshot.chats.length, 1);
  assert.equal(snapshot.chats[0].chatId, 'chat-a');
  assert.equal(panel.messages.find(message => message.type === 'control.flow.selection').messageId, 'm1');
  f.windows.recordFlow('/projects/A', 'chat-a', 'A', { route: { ...route, revision: 2, sessionStatus: 'unknown', sessionError: 'ACK missing' } });
  await settle();
  assert.equal(panel.messages.filter(message => message.type === 'control.flow.snapshot').at(-1).chats[0].routes[0].sessionError, 'ACK missing');
  panel.send({ type: 'client.ready' }); await settle();
  assert.equal(panel.messages.filter(message => message.type === 'control.flow.selection').length, 1);
  f.windows.dispose(); await settle();
  const restored = editorFixture({ orderStore });
  await restored.windows.open('/projects/A', undefined, 'flow'); restored.panels[0].send({ type: 'client.ready' }); await settle();
  const cached = restored.panels[0].messages.find(message => message.type === 'control.flow.snapshot');
  assert.equal(cached.chats[0].routes[0].restored, true);
  assert.equal(restored.actions.length, 0);
  restored.windows.dispose();
});

test('editor tab is singleton per project under concurrent opening; close/reopen leaves task state alone', async()=>{
  const f=editorFixture();
  await Promise.all([f.windows.open('/projects/A'),f.windows.open('/projects/A',{workflowId:'flow-one',taskId:'task-one'})]);
  assert.equal(f.panels.length,1);assert.deepEqual(f.moves,[]);assert.equal(f.panels[0].column,-2);
  f.panels[0].send({type:'client.ready'});await settle();
  assert.equal(f.reads.at(-1),'/projects/A');
  assert.equal(f.panels[0].messages.find(value=>value.type==='control.center.selection').taskId,'task-one');
  assert.ok(f.panels[0].messages.some(value=>value.type==='project.tasks'));
  f.timers[0].callback();await settle();assert.equal(f.reads.length,2);
  f.panels[0].send({type:'run.cancel'});f.panels[0].send({type:'chat.send'});await settle();assert.equal(f.actions.length,0);
  f.panels[0].send({type:'project.task.open',workflowId:'flow-one',taskId:'task-one',target:'feedback'});await settle();
  assert.equal(f.actions[0].root,'/projects/A');assert.equal(f.actions[0].message.target,'feedback');
  f.panels[0].dispose();assert.equal(f.timers[0].cleared,true);
  await f.windows.open('/projects/A');assert.equal(f.panels.length,2);assert.equal(f.moves.length,0);
  await f.windows.open('/projects/B');assert.equal(f.panels.length,3);
  // One restorable view type; each tab carries its own project binding.
  assert.ok(f.panels.every(panel=>panel.type==='agentFactory.controlCenter'));
  f.panels[2].send({type:'client.ready'});await settle();
  assert.equal(JSON.stringify(f.panels[2].messages.find(value=>value.type==='control.center.project')),JSON.stringify({type:'control.center.project',projectRoot:'/projects/B',view:'flow',tabOrder:[]}));
  assert.equal(f.reads.at(-1),'/projects/B');
  f.windows.dispose();assert.ok(f.panels.every(panel=>panel.disposed));
});

test('request views wait for webview readiness and preserve the exact read-only payload',async()=>{
  const f=editorFixture();
  const view={title:'작업 A',agentId:'worker-A',runId:'run-A2',fields:{goal:'목표',scope:'범위',completion:'완료 기준',references:'메시지 m-1'},
    changes:[{number:2,text:'이번 수정'}],original:'원문😀\n'.repeat(5000),metadata:'{"taskId":"task-A"}'};
  await f.windows.showRequest('/projects/A',view);
  assert.equal(f.panels.length,1);
  assert.equal(f.panels[0].messages.some(message=>message.type==='request.view'),false);
  f.panels[0].send({type:'client.ready'});await settle();
  assert.deepEqual(f.panels[0].messages.find(message=>message.type==='request.view').view,view);
  assert.equal(f.documents.length,0,'The default view does not open an editable request file');
  assert.equal(f.actions.length,0,'Reading a request dispatches no work');
  f.windows.dispose();
});

test('editor tabs open on desktop and web hosts without requesting new OS windows',async()=>{
  for(const options of [{active:false},{supported:false},{web:true},{moveError:true}]){
    const f=editorFixture(options);await f.windows.open('/projects/A');assert.equal(f.moves.length,0);assert.equal(f.panels.length,1);assert.equal(f.panels[0].column,-2);f.windows.dispose();
  }
});

test('close while refresh is pending suppresses delivery; refresh errors remain display errors',async()=>{
  let done;const pending=new Promise(resolve=>{done=resolve;});
  const f=editorFixture({read:()=>pending});await f.windows.open('/projects/A');f.panels[0].send({type:'client.ready'});
  f.panels[0].dispose();done([]);await settle();assert.equal(f.panels[0].messages.filter(value=>value.type==='project.tasks').length,0);
  const failed=editorFixture({read:()=>{throw new Error('Fixture refresh error');}});await failed.windows.open('/projects/A');failed.panels[0].send({type:'client.ready'});await settle();
  assert.match(failed.panels[0].messages.find(value=>value.type==='project.tasks').error,/Fixture refresh error/);assert.equal(failed.actions.length,0);failed.windows.dispose();
});

test('chat template has no center tabs or hidden center; navigation is validated',async()=>{
  const html=await readFile(new URL('../../templates/chat.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/id="maestro-(mode|open|center)"/);assert.match(html,/id="prompt"/);assert.match(html,/id="timeline"/);
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  assert.deepEqual(parseClientMessage({type:'control.center.open'}),{type:'control.center.open'});
  assert.equal(parseClientMessage({type:'control.center.open',workflowId:'flow-one'}),undefined);
  assert.equal(parseClientMessage({type:'control.center.open',workflowId:'../bad',taskId:'task-one'}),undefined);
});


test('tab movement and group closure do not dispose a surviving editor; reopening focuses it',async()=>{
  const f=editorFixture();await f.windows.open('/projects/A');
  f.moveTab();assert.equal(f.panels[0].disposed,false);
  await f.windows.open('/projects/A');assert.equal(f.panels.length,1);assert.ok(f.panels[0].reveals>0);
  assert.equal(f.moves.length,0);assert.equal(f.actions.length,0);f.windows.dispose();
});


test('worker relationships preserve stable IDs across tasks and explicit fixture domains without fabricating assignments',async()=>{
  const context={};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const rows=context.AgentFactoryChat.maestroWorkers([{id:'flow-a',tasks:[
    {id:'one',domain:'API',workAgentId:'same-worker',runs:[{agentId:'same-worker',runId:'one',status:'completed',role:'work'},{agentId:'verifier',runId:'verify',role:'verification',status:'running'}]},
    {id:'two',domain:'Extension',workAgentId:'same-worker',runs:[]},
    {id:'three',title:'API fake domain',runs:[{agentId:'same-worker',model:'API-model',runId:'three',status:'running'}]},
    {id:'unassigned',title:'No assignment'}]}]);
  assert.deepEqual(Array.from(rows,row=>[row.task.id,row.agentId,row.domain]),[['one','same-worker','API'],['one','verifier','API'],['two','same-worker','Extension'],['three','same-worker','']]);
  assert.equal(context.AgentFactoryChat.maestroActivity(undefined),'unknown');
  assert.equal(context.AgentFactoryChat.maestroActivity({status:'completed'}),'completed');
  assert.equal(context.AgentFactoryChat.maestroActivity({status:'needs-human-decision'}),'decision');
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  const request={type:'project.task.open',workflowId:'flow-a',taskId:'one',target:'result',agentId:'same-worker',runId:'one'};
  assert.deepEqual(parseClientMessage(request),request);
  assert.equal(parseClientMessage({...request,runId:'../other'}),undefined);
  assert.equal(parseClientMessage({...request,agentId:undefined}),undefined);
  // The work request opens like the report: only with the exact agent and run.
  assert.deepEqual(parseClientMessage({...request,target:'request'}),{...request,target:'request'});
  assert.equal(parseClientMessage({...request,target:'request',runId:undefined}),undefined);
  assert.equal(parseClientMessage({...request,target:'request',agentId:'../x'}),undefined);
});

test('worker index names the model and first assignment, lists every open task and only the newest ended one',async()=>{
  const context={};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const row=(id,status,at,extra={})=>({agentId:'same-model-a',entry:{id:'flow-'+id,status:'active'},task:{id,title:'Task '+id,...extra.task},run:extra.run,status,at,domain:'',domainName:''});
  const index=context.AgentFactoryChat.maestroWorkerIndex([
    row('first','completed','2026-10-01T00:00:00Z',{task:{allocation:{unitReason:'  One owner for the API  '}},run:{model:'model-x'}}),
    row('older-done','failed','2026-10-02T00:00:00Z'),
    row('newest-done','completed','2026-10-05T00:00:00Z',{run:{provider:'claude'}}),
    row('running','running','2026-10-04T00:00:00Z'),
    row('waiting','waiting','2026-10-06T00:00:00Z'),
    {...row('other','running','2026-10-06T00:00:00Z',{run:{model:'model-x'}}),agentId:'same-model-b'}],undefined,Date.parse('2026-10-06T01:00:00Z'));
  const [a,b]=index;
  assert.equal(a.agentId,'same-model-a');assert.equal(b.agentId,'same-model-b','Workers on the same model stay separate');
  assert.equal(a.model,'model-x','The newest run that recorded a model names the worker');assert.equal(a.provider,'');
  assert.equal(a.purpose,'Task first');assert.equal(a.purposeReason,'One owner for the API','The purpose is the first assignment, not the latest request');
  assert.deepEqual(Array.from(a.current,value=>value.task.id),['running','waiting'],'Running work leads even when a waiting task is newer');
  assert.equal(a.ended.task.id,'newest-done','Only the newest ended task is listed; older ones stay in history');
  assert.equal(a.status,'running','The row state is an open task, not a past result');
  // The row's task: title, state and the line under the row all describe the most urgent open task.
  assert.equal(a.primary.task.id,'running');assert.equal(a.primaryShort,'Task running');assert.equal(a.status,a.primary.status);
  const ended=context.AgentFactoryChat.maestroWorkerIndex([row('only','completed','2026-10-05T00:00:00Z',{run:{provider:'codex'}})],undefined,Date.now())[0];
  assert.equal(ended.model,'');assert.equal(ended.provider,'codex');assert.equal(ended.current.length,0);assert.equal(ended.status,'completed');
  assert.equal(ended.primary,ended.ended,'Without open work the row task is the newest ended one, with its own result');
  assert.equal(ended.purposeReason,'');
});

test('purpose and result lines shorten recorded text by rule without adding facts',async()=>{
  const context={};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const {maestroPurpose:purpose,maestroResultLine:result}=context.AgentFactoryChat;
  assert.equal(purpose('Agent Factory 작업 조율을 다양한 정상·경계·실패 조건에서 반복 시험하고, 실제 실행 증거와 남은 취약 지점을 보고하십시오. 단순 계산 반복이 아니라'),'Agent Factory 작업 조율을 다양한 정상·경계·실패 조건에서 반복 시험');
  assert.equal(purpose('사용자님이 승인하셨습니다. 하나의 채팅에서 실행 기반을 구현하고, 진전을 감찰하십시오.'),'하나의 채팅에서 실행 기반 구현');
  assert.equal(purpose('사용자님의 “다시 수정해”에 따라 작업자 항목의 높이를 바로잡으십시오.'),'작업자 항목의 높이 바로잡기');
  assert.equal(purpose('주문 목록 반응형 정렬 조정을 진행하십시오.'),'주문 목록 반응형 정렬 조정');
  assert.equal(purpose('Maestro 운영 설계 Document 재작업 2 (Scribe, 교훈 작성 2단계 분리 추가)'),'Maestro 운영 설계 Document 재작업 2 (Scribe, 교훈 작성 2단계 분리 추가)','A short title is kept as recorded');
  assert.equal(purpose('Fix the import order.'),'Fix the import order');
  // A series item keeps its own label: object of the instruction + item label; A and B stay distinct.
  assert.equal(purpose('작업 조율 재시험 A: 독립 계산을 실행하고 결과를 반환하십시오.'),'독립 계산 재시험 A');
  assert.equal(purpose('작업 조율 재시험 B: 독립 계산을 실행하고 결과를 반환하십시오.'),'독립 계산 재시험 B');
  assert.equal(purpose('작업 조율 테스트 A: 독립된 계산을 실행하고 실제 결과를 Main에 반환하십시오.'),'독립된 계산 테스트 A');
  assert.equal(purpose('Brief 1: 통제 화면 버튼 연결과 Main 지침의 자동 배분 안내 (extension, Work, 같은 세션)'),'Brief 1: 통제 화면 버튼 연결과 Main 지침의 자동 배분 안내 (extension, Work, 같은 세션)','Without a stated object the title is kept');
  assert.equal(purpose(''),'');assert.equal(purpose(undefined),'');
  assert.equal(result('48개 고유 사례를 각각 3회 실행하여 본시험 144회가 모두 통과했습니다. 기존 사례 43개를 사용했습니다.'),'48개 고유 사례를 각각 3회 실행하여 본시험 144회가 모두 통과했습니다.','Numbers come only from the record');
  assert.equal(result('사용자님, **코드 구현이 완료되었습니다.** 설치본은 그대로입니다.'),'코드 구현이 완료되었습니다.');
  assert.equal(result('사용자님 요청에 따라 [초안](a.md) 두 건을 작성했습니다.'),'초안 두 건을 작성했습니다.');
  assert.equal(result('네. 실행 중인 작업에는 강제 종료를 제공합니다.'),'네. 실행 중인 작업에는 강제 종료를 제공합니다.');
  assert.equal(result(''),'','Nothing recorded stays empty for the caller to say so');
});

test('worker rows follow terminal task records, group by next action and show recorded relative times only', async () => {
  const context={Intl,Date};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const {maestroStatus:status,maestroAssignment:assignment,maestroSection:section,maestroRelative:relative}=context.AgentFactoryChat;
  // A verification that was never requested keeps its initial pending record without running.
  assert.equal(status({status:'completed'},{workStatus:'completed',verificationDisposition:'not-requested',verificationStatus:'pending',runs:[{role:'work',receipt:{outcome:'completed'}}]}),'completed');
  assert.equal(status({status:'completed'},{workStatus:'completed',verificationStatus:'pending',runs:[{role:'work',receipt:{outcome:'completed'}}]}),'verifying');
  assert.equal(section('verifying','2026-01-01T00:00:00Z',Date.parse('2026-10-10T00:00:00Z')),'active','A task under check stays with active work');
  assert.equal(status({status:'cancelled'},{workStatus:'cancelled',runs:[{role:'work',status:'needs-human-decision'}]}),'cancelled');
  assert.equal(status({status:'needs-human-decision'},{workStatus:'blocked',runs:[{role:'work',status:'needs-human-decision'}]}),'decision');
  assert.equal(assignment({workStatus:'cancelled'},{role:'work',status:'needs-human-decision'}),'cancelled');
  assert.equal(assignment({workStatus:'blocked'},{role:'work',status:'needs-human-decision'}),'decision');
  assert.equal(assignment({workStatus:'completed',verificationStatus:'running'},{role:'verification',status:'running'}),'running','Verification uses its own record');
  assert.equal(assignment({workStatus:'completed',verificationStatus:'completed'},{role:'verification',status:'running'}),'completed');
  assert.equal(assignment({workStatus:'pending'},undefined),'waiting');
  assert.equal(assignment({workStatus:'completed'},undefined),'unknown');
  const now=Date.parse('2026-10-09T12:00:00Z');
  assert.equal(section('decision','2026-09-01T00:00:00Z',now),'attention');
  assert.equal(section('running',undefined,now),'active');
  assert.equal(section('failed','2026-10-09T02:00:00Z',now),'recent');
  assert.equal(section('completed','2026-10-07T00:00:00Z',now),'earlier');
  assert.equal(section('completed',undefined,now),'earlier','Missing times never count as recent');
  // Unit and sign selection; the wording itself belongs to the runtime's Intl data.
  const narrow=language=>new Intl.RelativeTimeFormat(language,{numeric:'auto',style:'narrow'});
  assert.equal(relative('2026-10-09T11:57:00Z',now,'en'),narrow('en').format(-3,'minute'));
  assert.equal(relative('2026-10-09T09:00:00Z',now,'ko'),narrow('ko').format(-3,'hour'));
  assert.equal(relative('2026-10-09T11:59:40Z',now,'en'),narrow('en').format(0,'second'));
  assert.equal(relative('2026-10-08T10:00:00Z',now,'en'),narrow('en').format(-1,'day'));
  assert.equal(relative('not-a-time',now,'en'),'');
  assert.equal(relative(undefined,now,'ko'),'');
});


test('restored tabs rebind their project; duplicates and races with manual opening leave one tab per project', async()=>{
  const f=editorFixture();
  const restored=(column=1)=>{const panel={...f.panels.length?{}:{},viewType:'agentFactory.controlCenter',title:'',viewColumn:column,disposed:false,reveals:0,messages:[],
    webview:{options:undefined,html:'',onDidReceiveMessage(listener){panel.receive=listener;return {dispose(){}};},postMessage(message){panel.messages.push(message);return Promise.resolve(true);}},
    onDidChangeViewState(){return {dispose(){}};},
    onDidDispose(listener){panel.onDispose=listener;return {dispose(){}};},reveal(){panel.reveals++;},dispose(){if(panel.disposed)return;panel.disposed=true;panel.onDispose?.();},send(message){panel.receive?.(message);}};return panel;};
  const a=restored(2);await f.windows.revive('/projects/A',a);
  assert.equal(a.disposed,false);assert.equal(a.webview.html,'<html>Center</html>');assert.equal(a.webview.options.enableScripts,true);
  // The only open project needs no name in its tab title.
  assert.equal(a.title,'Work');assert.equal(a.viewColumn,2,'Restored tab keeps the position VS Code restored');
  a.send({type:'client.ready'});await settle();
  assert.equal(JSON.stringify(a.messages.find(value=>value.type==='control.center.project')),JSON.stringify({type:'control.center.project',projectRoot:'/projects/A',view:'flow',tabOrder:[]}));
  assert.ok(a.messages.some(value=>value.type==='project.tasks'));
  assert.equal(f.timers.length,1,'One poller for the restored tab');
  // A manual open focuses the restored tab instead of creating another.
  await f.windows.open('/projects/A');assert.equal(f.panels.length,0);assert.equal(a.reveals,1);
  // A second restored copy of the same project is closed; another project restores separately.
  const copy=restored();await f.windows.revive('/projects/A',copy);assert.equal(copy.disposed,true);assert.equal(f.timers.length,1);
  const b=restored();await f.windows.revive('/projects/B',b);assert.equal(b.disposed,false);assert.equal(f.timers.length,2);
  b.send({type:'client.ready'});await settle();assert.equal(b.messages.find(value=>value.type==='control.center.project').projectRoot,'/projects/B');
  // Closing a tab clears only that project's poller; the other tab is unaffected.
  a.dispose();assert.equal(f.timers[0].cleared,true);assert.equal(f.timers[1].cleared,undefined);
  f.windows.dispose();assert.equal(b.disposed,true);
  const late=restored();await f.windows.revive('/projects/A',late);assert.equal(late.disposed,true,'No tab is bound after extension shutdown');

  // Restore and manual open racing for the same project end with one tab.
  const race=editorFixture();const revived=restored();
  await Promise.all([race.windows.open('/projects/C'),race.windows.revive('/projects/C',revived)]);
  assert.equal(race.panels.length+(revived.disposed?0:1),1);assert.equal(race.timers.filter(timer=>!timer.cleared).length,1);race.windows.dispose();
  const reverse=editorFixture();const first=restored();
  await Promise.all([reverse.windows.revive('/projects/D',first),reverse.windows.open('/projects/D')]);
  assert.equal(first.disposed,false);assert.equal(reverse.panels.length,0);assert.equal(first.reveals,1);reverse.windows.dispose();
});

test('hiding a tab is not closing it; only dispose ends polling', async()=>{
  const f=editorFixture();await f.windows.open('/projects/A');const panel=f.panels[0];panel.send({type:'client.ready'});await settle();
  panel.active=false;assert.equal(panel.disposed,false);f.timers[0].callback();await settle();assert.equal(f.reads.length,2);
  await f.windows.open('/projects/A');assert.equal(f.panels.length,1);f.windows.dispose();
});

test('each screen opens as its own editor tab and a restored tab keeps its screen', async()=>{
  const module={exports:{}};runInNewContext(centerBundle.outputFiles[0].text,{module,exports:module.exports,Buffer,require:name=>name==='vscode'?{}:nodeRequire(name)});
  const view=module.exports.restoredControlCenterView;
  assert.equal(view({controlView:'performers'}),'flow','legacy performer editors restore to the unified work screen');
  assert.equal(view({controlView:'logs'}),'logs');
  assert.equal(view({controlView:'usage'}),'dashboard','legacy usage editors restore to the dashboard');
  assert.equal(view({controlView:'dashboard'}),'dashboard');
  assert.equal(view({controlView:'flow',usageVisible:true}),'flow');
  assert.equal(view({usageVisible:true}),'dashboard','tabs saved before separate editors keep their visible screen');
  assert.equal(view({flowsVisible:true}),'flow');
  assert.equal(view({logsVisible:true}),'logs');
  assert.equal(view({controlView:'bogus'}),'flow');
  assert.equal(view(undefined),'flow');
  const f=editorFixture();
  await f.windows.open('/projects/A');await f.windows.open('/projects/A',undefined,'logs');await f.windows.open('/projects/A',undefined,'logs');
  assert.equal(f.panels.length,2,'the logs screen gets one editor of its own, reused on the next open');
  f.panels[0].send({type:'client.ready'});await settle();
  f.panels[0].send({type:'control.view.open',view:'dashboard'});await settle();
  assert.equal(f.panels.length,3,'a tab button opens that screen as another editor');
  f.windows.dispose();
});

test('the chat test bridge captures a screen without taking focus and closes only a screen it opened', async()=>{
  // 2026-10-18: the AI captures control center screens itself; the Human's layout and focus stay as they were.
  const f=editorFixture();const reports=[];
  f.windows.debugTap={report:(target,message)=>reports.push({target,message})};
  const opening=f.windows.debugTarget('/projects/A','logs');await settle();
  assert.equal(f.panels.length,1);
  assert.deepEqual({...f.panels[0].column},{viewColumn:-2,preserveFocus:true},'a screen opened for a capture does not take focus');
  f.panels[0].send({type:'client.ready'});
  const target=await opening;
  assert.deepEqual({id:target.id,opened:target.opened},{id:'control-center:logs:/projects/A',opened:true});
  assert.equal(await f.windows.debugPost(target.id,{type:'debug.capture.request',requestId:'r1'}),true);
  assert.equal(f.panels[0].messages.at(-1).type,'debug.capture.request');
  f.panels[0].send({type:'debug.report',requestId:'r1',kind:'capture',payload:{html:'<html></html>'}});
  assert.deepEqual(reports.map(report=>[report.target,report.message.requestId]),[['control-center:logs:/projects/A','r1']]);
  target.close();
  assert.equal(f.panels[0].disposed,true,'the screen opened for the capture is closed again');
  await f.windows.open('/projects/A',undefined,'logs');f.panels[1].send({type:'client.ready'});await settle();
  const existing=await f.windows.debugTarget('/projects/A','logs');
  assert.equal(existing.opened,false);assert.equal(f.panels[1].reveals,0,'an open screen is not revealed');
  existing.close();assert.equal(f.panels[1].disposed,false,'a screen the Human opened stays open');
  assert.equal(await f.windows.debugTarget('/projects/A','bogus'),undefined);
  f.windows.dispose();
});

test('restored project roots are validated against the workspace and never guessed', async()=>{
  const module={exports:{}};runInNewContext(centerBundle.outputFiles[0].text,{module,exports:module.exports,Buffer,require:name=>name==='vscode'?{}:nodeRequire(name)});
  const root=module.exports.restoredControlCenterRoot;
  assert.equal(root({projectRoot:'/work/a'},['/work/a','/work/b']),'/work/a');
  assert.equal(root({projectRoot:'/work/a/sub/'},['/work/a']),'/work/a/sub');
  assert.equal(root({projectRoot:'/work/b'},['/work/a']),undefined,'Another workspace project is not opened');
  assert.equal(root({projectRoot:'/work/a/../b'},['/work/a']),undefined);
  assert.equal(root({projectRoot:'/work/ab'},['/work/a']),undefined);
  assert.equal(root({projectRoot:'relative'},['/work/a']),undefined);
  assert.equal(root({projectRoot:42},['/work/a']),undefined);
  assert.equal(root({projectRoot:'/'+'x'.repeat(5000)},['/']),undefined);
  assert.equal(root(undefined,['/work/a']),'/work/a','State saved before binding uses the only workspace folder');
  assert.equal(root({centerView:'tasks'},['/work/a','/work/b']),undefined,'Ambiguous older state is closed');
  assert.equal(root(null,[]),undefined);
});

test('control center restoration is registered for activation and VS Code serialization', async()=>{
  const manifest=JSON.parse(await readFile(new URL('../../package.json',import.meta.url),'utf8'));
  assert.ok(manifest.activationEvents.includes('onWebviewPanel:agentFactory.controlCenter'));
  assert.ok(manifest.activationEvents.includes('onWebviewPanel:agentFactory.mainChat'));
  const bootstrap=await readFile(new URL('../../src/core/bootstrap.ts',import.meta.url),'utf8');
  assert.match(bootstrap,/registerWebviewPanelSerializer\(CONTROL_CENTER_VIEW_TYPE/);
  assert.match(bootstrap,/reviveControlCenter\(panel, state\)/);
  const script=await readFile(new URL('../../static/js/control-center.js',import.meta.url),'utf8');
  assert.match(script,/projectRoot: state\.projectRoot/,'The webview keeps its project binding in the state VS Code restores');
});

test('domain edits from a tab return their result to it and refresh the shared list once more after an in-flight read', async()=>{
  const json=value=>JSON.parse(JSON.stringify(value));let release;const edits=[];let revision=1;
  const f=editorFixture();
  const windows=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},
    async()=>[{id:'flow',tasks:[]}],async()=>{},
    async()=>{const value={revision,domains:[],assignments:{}};if(release)await release;return value;},
    async(root,edit)=>{edits.push({root,edit});if(edit.name==='taken')throw Object.assign(new Error('already exists'),{code:'domain_name_taken'});revision++;return {revision,domains:[],assignments:{}};});
  await windows.open('/projects/A');const panel=f.panels.at(-1);panel.send({type:'client.ready'});await settle();
  assert.equal(panel.messages.filter(value=>value.type==='project.tasks').at(-1).domains.revision,1);
  let unblock;release=new Promise(resolve=>{unblock=resolve;});
  f.timers.at(-1).callback();await settle();
  panel.send({type:'domain.create',name:'Docs',revision:1});await settle();
  release=undefined;unblock();for(let i=0;i<5;i++)await settle();
  assert.deepEqual(json(edits[0]),{root:'/projects/A',edit:{type:'domain.create',name:'Docs',revision:1}});
  assert.deepEqual(json(panel.messages.find(value=>value.type==='domain.result')),{type:'domain.result',edit:'domain.create'});
  assert.equal(panel.messages.filter(value=>value.type==='project.tasks').at(-1).domains.revision,2,'The read that raced the edit is followed by a fresh one');
  panel.send({type:'domain.create',name:'taken',revision:2});for(let i=0;i<5;i++)await settle();
  assert.deepEqual(json(panel.messages.filter(value=>value.type==='domain.result').at(-1)),{type:'domain.result',edit:'domain.create',error:'already exists',code:'domain_name_taken'});
  const failing=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>[],async()=>{},async()=>{throw new Error('store invalid');});
  await failing.open('/projects/B');const other=f.panels.at(-1);other.send({type:'client.ready'});await settle();
  assert.deepEqual(json(other.messages.filter(value=>value.type==='project.tasks').at(-1)),{type:'project.tasks',entries:[],domainsError:'Error: store invalid'},'A domain read failure keeps the task list');
  other.send({type:'domain.assign',agentId:'work-a',domainId:'domain-aaaaaaaaaaaa',revision:0});for(let i=0;i<5;i++)await settle();
  assert.equal(other.messages.filter(value=>value.type==='domain.result').at(-1).code,'domains_unavailable');
  windows.dispose();failing.dispose();f.windows.dispose();
});

test('team records join the list read; unchanged reads are not reposted; stale history replies and missing run files are handled', async()=>{
  const json=value=>JSON.parse(JSON.stringify(value));
  const f=editorFixture();let tasks=[{id:'flow',tasks:[]}];let rosterReads=0,roster={status:'ok',workers:[{agentId:'work-a',availability:'busy',removed:false,current:[],queued:[],failed:[],holds:[],taskCounts:{},runCount:1}]};
  const histories=[];
  const team={async roster(){rosterReads++;return roster;},
    async history(root,agentId){return new Promise(resolve=>histories.push({agentId,resolve}));},
    async runDocument(root,agentId,runId,document){return runId==='run-present'?'/records/'+agentId+'/'+runId+'/'+document:undefined;}};
  const windows=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>tasks,async()=>{},async()=>undefined,undefined,undefined,undefined,team);
  await windows.open('/projects/T');const panel=f.panels.at(-1);panel.send({type:'client.ready'});for(let i=0;i<4;i++)await settle();
  const lists=()=>panel.messages.filter(value=>value.type==='project.tasks');
  assert.deepEqual(json(lists().at(-1).team),json(roster),'The roster arrives with the task records');
  // An identical periodic read is not posted again: only its observation time moves (the view keeps its DOM and scroll).
  f.timers.at(-1).callback();for(let i=0;i<4;i++)await settle();
  assert.equal(lists().length,1);assert.equal(panel.messages.at(-1).type,'project.tasks.unchanged');
  assert.equal(rosterReads,1,'Unchanged records reuse the roster read within its age');
  // A manual refresh always answers in full and re-reads the roster; changed records post again.
  panel.send({type:'project.tasks.request'});for(let i=0;i<4;i++)await settle();
  assert.equal(lists().length,2);assert.equal(rosterReads,2);
  tasks=[{id:'flow',tasks:[{id:'new'}]}];f.timers.at(-1).callback();for(let i=0;i<4;i++)await settle();
  assert.equal(lists().length,3);assert.equal(rosterReads,3,'Changed task records re-read the roster');
  // A runtime without the command reports it; the task list still arrives.
  roster={status:'unsupported'};panel.send({type:'project.tasks.request'});for(let i=0;i<4;i++)await settle();
  assert.deepEqual(json(lists().at(-1).team),{status:'unsupported'});assert.deepEqual(json(lists().at(-1).entries),json(tasks));
  // History replies carry their request ID; a slower reply to an older request arrives later and the view can drop it.
  panel.send({type:'team.history.request',agentId:'work-a',requestId:1});panel.send({type:'team.history.request',agentId:'work-a',requestId:2});await settle();
  histories[1].resolve({status:'ok',agentId:'work-a',tasks:[]});for(let i=0;i<3;i++)await settle();
  histories[0].resolve({status:'error',agentId:'work-a',error:'old'});for(let i=0;i<3;i++)await settle();
  assert.deepEqual(json(panel.messages.filter(value=>value.type==='team.history')).map(value=>value.requestId),[2,1]);
  // Run files open by exact agent/run; a missing one is reported, nothing else opens.
  panel.send({type:'team.run.open',agentId:'work-a',runId:'run-present',document:'receipt'});for(let i=0;i<3;i++)await settle();
  panel.send({type:'team.run.open',agentId:'work-a',runId:'run-absent',document:'result'});for(let i=0;i<3;i++)await settle();
  assert.deepEqual(f.documents,['/records/work-a/run-present/receipt']);
  assert.match(panel.messages.filter(value=>value.type==='host.notice').at(-1).text,/run-absent/);
  windows.dispose();f.windows.dispose();
});

test('each periodic read follows running workers\' latest action without re-reading the whole roster', async()=>{
  const json=value=>JSON.parse(JSON.stringify(value));
  const f=editorFixture();let rosterReads=0,liveReads=0,action={category:'command',phase:'started',text:'npm test'},liveFails=false;
  const roster={status:'ok',workers:[{agentId:'work-a',availability:'busy',removed:false,current:[],queued:[],failed:[],holds:[],latestRun:{runId:'run-a',status:'running'},taskCounts:{},runCount:1}]};
  const team={async roster(){rosterReads++;return roster;},async history(){return {status:'ok',tasks:[]};},async runDocument(){return undefined;},
    async live(root,known){liveReads++;if(liveFails)throw new Error('events unavailable');return {...known,workers:known.workers.map(worker=>({...worker,latestRun:{...worker.latestRun,liveActivity:action}}))};}};
  const windows=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>[{id:'flow',tasks:[]}],async()=>{},async()=>undefined,undefined,undefined,undefined,team);
  await windows.open('/projects/L');const panel=f.panels.at(-1);panel.send({type:'client.ready'});for(let i=0;i<4;i++)await settle();
  const lists=()=>panel.messages.filter(value=>value.type==='project.tasks');
  assert.equal(rosterReads,1);assert.equal(liveReads,0,'A fresh roster read already carries the live part');
  f.timers.at(-1).callback();for(let i=0;i<4;i++)await settle();
  assert.equal(rosterReads,1,'The roster itself is not re-read within its age');assert.equal(liveReads,1);
  assert.deepEqual(json(lists().at(-1).team.workers[0].latestRun.liveActivity),json(action),'A new action is posted on the next tick');
  f.timers.at(-1).callback();for(let i=0;i<4;i++)await settle();
  assert.equal(panel.messages.at(-1).type,'project.tasks.unchanged','An unchanged action is not reposted');
  action={category:'tool',phase:'completed',text:'Reasoning',kind:'think'};f.timers.at(-1).callback();for(let i=0;i<4;i++)await settle();
  assert.deepEqual(json(lists().at(-1).team.workers[0].latestRun.liveActivity),json(action));
  liveFails=true;f.timers.at(-1).callback();for(let i=0;i<4;i++)await settle();
  assert.equal(panel.messages.at(-1).type,'project.tasks','The unified work screen surfaces failed live reads');
  assert.equal(panel.messages.at(-1).team.status,'error');
  windows.dispose();f.windows.dispose();
});

test('display domains prefer the editable membership, then the recorded allocation name through former names', async()=>{
  const context={Intl,Date};
  // The shared domain label resolver loads before maestro.js in the control center.
  runInNewContext(await readFile(new URL('../../static/js/execution-references.js',import.meta.url),'utf8'),context);
  runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const resolve=context.AgentFactoryChat.maestroDomain;
  const registry={revision:3,domains:[{id:'domain-aaaaaaaaaaaa',name:'Extension UI',aliases:['Extension']},{id:'domain-bbbbbbbbbbbb',name:'Docs',aliases:[]}],
    assignments:{'work-moved':{domainId:'domain-bbbbbbbbbbbb',setBy:{actor:'human'}},'work-unset':{domainId:null,setBy:{actor:'human'}}}};
  const plain=value=>JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(resolve(registry,'work-moved',{domain:'Extension'})),{key:'domain-bbbbbbbbbbbb',name:'Docs',domainId:'domain-bbbbbbbbbbbb',basis:'membership',setBy:{actor:'human'}});
  assert.deepEqual(plain(resolve(registry,'work-unset',{domain:'Extension'})),{key:'',name:'',basis:'membership',setBy:{actor:'human'}},'A Human unclassified choice wins over the record');
  assert.deepEqual(plain(resolve(registry,'work-new',{domain:' extension '})),{key:'domain-aaaaaaaaaaaa',name:'Extension UI',domainId:'domain-aaaaaaaaaaaa',basis:'allocation',recorded:'extension'});
  assert.deepEqual(plain(resolve(registry,'work-new',{domain:'Runtime'})),{key:'name:Runtime',name:'Runtime',basis:'allocation',recorded:'Runtime'});
  assert.deepEqual(plain(resolve(undefined,'work-new',{domain:'Runtime'})),{key:'name:Runtime',name:'Runtime',basis:'allocation',recorded:'Runtime'});
  assert.deepEqual(plain(resolve(registry,'work-new',{})),{key:'',name:'',basis:'none'});
  // A provisional new domain named 미분류 never captures a task whose recorded name is 미분류; membership still places workers.
  const withNew={...registry,domains:[...registry.domains,{id:'domain-cccccccccccc',name:'미분류',provisional:true,aliases:[]}],assignments:{'work-placed':{domainId:'domain-cccccccccccc',setBy:{actor:'human'}}}};
  assert.deepEqual(plain(resolve(withNew,'work-new',{domain:'미분류'})),{key:'name:미분류',name:'미분류',basis:'allocation',recorded:'미분류'});
  assert.equal(resolve(withNew,'work-placed',{}).key,'domain-cccccccccccc');
  // A task's recorded domain ID follows a merge to the domain that holds it now.
  const merged={...registry,mergedDomains:{'domain-dddddddddddd':{name:'Control screen',aliases:[],mergedInto:'domain-aaaaaaaaaaaa'}}};
  assert.equal(resolve(merged,'work-new',{domainId:'domain-dddddddddddd',domain:'Control screen'}).name,'Extension UI');
  assert.equal(resolve(merged,'work-new',{domain:'control screen'}).domainId,'domain-aaaaaaaaaaaa','merged names keep linking');
});


test('worker actions confirm stop and removal, never run twice at once, report failures and refresh', async()=>{
  const f=editorFixture();const json=value=>JSON.parse(JSON.stringify(value));
  let release;const calls=[];let reads=0;
  const control={async command(root,action){calls.push(['command',root,action.agentId,action.text]);if(release)await release;return {mode:'addition',loopId:'loop-a'};},
    async stop(root,action){calls.push(['stop',action.loopId,action.taskId]);if(action.taskId==='bad')throw Object.assign(new Error('Only an exactly bound single-task Loop can be stopped'),{code:'loop_stop_scope'});return {};},
    async remove(root,action){calls.push(['remove',action.agentId,action.revision]);throw Object.assign(new Error('Stop this worker\'s running task before removing it'),{code:'worker_running'});}};
  const windows=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>{reads++;return [{id:'flow',tasks:[]}];},async()=>{},async()=>undefined,undefined,control);
  await windows.open('/projects/A');const panel=f.panels.at(-1);panel.send({type:'client.ready'});await settle();
  const results=()=>json(panel.messages.filter(value=>value.type==='worker.result'));
  let unblock;release=new Promise(resolve=>{unblock=resolve;});
  panel.send({type:'worker.command',agentId:'worker-a',text:'Do it',commandId:'cmd-00000001'});await settle();
  panel.send({type:'worker.command',agentId:'worker-a',text:'Again',commandId:'cmd-00000002'});await settle();
  assert.deepEqual(results().at(-1),{type:'worker.result',action:'worker.command',agentId:'worker-a',commandId:'cmd-00000002',error:'This agent\'s previous action is still in progress.',code:'worker_action_pending'});
  release=undefined;unblock();for(let i=0;i<6;i++)await settle();
  assert.deepEqual(calls,[['command','/projects/A','worker-a','Do it']],'The second action did not start while the first ran');
  assert.deepEqual(results().find(value=>value.commandId==='cmd-00000001'),{type:'worker.result',action:'worker.command',agentId:'worker-a',commandId:'cmd-00000001',result:{mode:'addition',loopId:'loop-a'}});
  assert.equal(f.prompts.length,0,'Instructions are not confirmed; they are the Human\'s own text');
  const before=reads;
  // Force stop asks first; declining sends nothing.
  f.answer(undefined);f.answer('');
  panel.send({type:'worker.stop',agentId:'worker-a',loopId:'loop-a',workflowId:'flow',taskId:'task'});for(let i=0;i<6;i++)await settle();
  assert.match(f.prompts.at(-1).text,/Force stop task task of worker-a/);assert.equal(f.prompts.at(-1).options.modal,true);
  assert.deepEqual(results().at(-1),{type:'worker.result',action:'worker.stop',agentId:'worker-a',cancelled:true});assert.equal(calls.length,1);
  f.answer(undefined);
  panel.send({type:'worker.stop',agentId:'worker-a',loopId:'loop-a',workflowId:'flow',taskId:'task'});for(let i=0;i<6;i++)await settle();
  assert.deepEqual(calls.at(-1),['stop','loop-a','task']);assert.deepEqual(results().at(-1).result,{});
  panel.send({type:'worker.stop',agentId:'worker-a',loopId:'loop-a',workflowId:'flow',taskId:'bad'});for(let i=0;i<6;i++)await settle();
  assert.equal(results().at(-1).code,'loop_stop_scope');
  panel.send({type:'worker.remove',agentId:'worker-a',revision:4});for(let i=0;i<6;i++)await settle();
  assert.match(f.prompts.at(-1).text,/Remove worker-a from the agent list\? Its tasks, runs, results and artifacts are kept/);
  assert.deepEqual(calls.at(-1),['remove','worker-a',4]);assert.equal(results().at(-1).code,'worker_running');
  assert.ok(reads>before+3,'Every action refreshes the records afterwards');
  const none=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>[],async()=>{});
  await none.open('/projects/B');const other=f.panels.at(-1);other.send({type:'client.ready'});await settle();
  other.send({type:'worker.command',agentId:'worker-a',text:'x',commandId:'cmd-00000003'});for(let i=0;i<6;i++)await settle();
  assert.equal(json(other.messages.filter(value=>value.type==='worker.result')).at(-1).code,'worker_control_unavailable');
  windows.dispose();none.dispose();f.windows.dispose();
});

test('provider handoff is confirmed and carries a control-center reference; supervision and models are read on request', async()=>{
  const f=editorFixture();const json=value=>JSON.parse(JSON.stringify(value));const calls=[];
  const control={async command(){},async stop(){},async remove(){},
    async handoff(root,action,reference){calls.push(['handoff',root,action.agentId,action.loopId,action.toModel,action.reason,reference]);return {id:'handoff-1'};},
    async supervise(root){calls.push(['supervise',root]);if(calls.filter(call=>call[0]==='supervise').length>1)throw new Error('supervise failed');return {verdicts:[{verdict:'stuck'}]};},
    async models(){return [{id:'claude-opus-5-5',provider:'claude'}];}};
  const windows=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>[],async()=>{},async()=>undefined,undefined,control);
  await windows.open('/projects/A');const panel=f.panels.at(-1);panel.send({type:'client.ready'});await settle();
  const of=type=>json(panel.messages.filter(value=>value.type===type));
  const action={type:'worker.handoff',agentId:'worker-a',loopId:'loop-a',toModel:'claude-opus-5-5',reason:'limit'};
  f.answer('');
  panel.send(action);for(let i=0;i<6;i++)await settle();
  assert.match(f.prompts.at(-1).text,/Move the current task of worker-a \(loop loop-a\) to a new session on claude-opus-5-5\?/);
  assert.equal(f.prompts.at(-1).options.modal,true);
  assert.deepEqual(of('worker.result').at(-1),{type:'worker.result',action:'worker.handoff',agentId:'worker-a',cancelled:true});assert.equal(calls.length,0);
  f.answer(undefined);
  panel.send(action);for(let i=0;i<6;i++)await settle();
  assert.deepEqual(f.prompts.at(-1).items,['Provider handoff']);
  assert.deepEqual(calls.at(-1).slice(0,6),['handoff','/projects/A','worker-a','loop-a','claude-opus-5-5','limit']);
  assert.match(calls.at(-1)[6],/^control-center:worker-a:loop-a:handoff:\d+$/);
  assert.deepEqual(of('worker.result').at(-1).result,{id:'handoff-1'});
  panel.send({type:'supervision.request'});for(let i=0;i<4;i++)await settle();
  assert.deepEqual(of('supervision.report').at(-1),{type:'supervision.report',report:{verdicts:[{verdict:'stuck'}]}});
  panel.send({type:'supervision.request'});for(let i=0;i<4;i++)await settle();
  assert.deepEqual(of('supervision.report').at(-1),{type:'supervision.report',error:'supervise failed'});
  panel.send({type:'handoff.models.request'});for(let i=0;i<4;i++)await settle();
  assert.deepEqual(of('handoff.models').at(-1),{type:'handoff.models',models:[{id:'claude-opus-5-5',provider:'claude'}]});
  windows.dispose();f.windows.dispose();
});

test('worker display order: saved IDs follow the Human, new workers lead, moves keep one entry per ID', async()=>{
  const context={};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const {maestroArrange:arrange,maestroReorder:reorder}=context.AgentFactoryChat;
  const json=value=>JSON.parse(JSON.stringify(value));
  const workers=['run','twin-a','twin-b','gpt'].map(agentId=>({agentId,model:agentId.startsWith('twin')?'same-model':agentId}));
  const ids=list=>json(list.map(worker=>worker.agentId));
  assert.deepEqual(ids(arrange(workers,[])),['run','twin-a','twin-b','gpt'],'No saved order keeps the usual order');
  assert.deepEqual(ids(arrange(workers,['gpt','twin-b','run','twin-a'])),['gpt','twin-b','run','twin-a']);
  // A worker without a saved place leads; a stale saved ID is skipped; same-model workers stay distinct by ID.
  assert.deepEqual(ids(arrange([...workers,{agentId:'new',model:'same-model'}],['stale','gpt','twin-b','run','twin-a'])),['new','gpt','twin-b','run','twin-a']);
  const group=['run','twin-a','twin-b','gpt'];
  assert.deepEqual(json(reorder(group,[],'gpt','run',false)),['gpt','run','twin-a','twin-b'],'Back to front');
  assert.deepEqual(json(reorder(group,[],'run','twin-a',true)),['twin-a','run','twin-b','gpt'],'Into the middle');
  assert.deepEqual(json(reorder(group,[],'run','gpt',true)),['twin-a','twin-b','gpt','run'],'Front to back');
  assert.equal(reorder(group,[],'twin-a','twin-a',true),undefined,'Dropped on itself');
  assert.equal(reorder(group,[],'twin-a','run',true),undefined,'Dropped into its own place');
  assert.equal(reorder(group,[],'twin-a','elsewhere',true),undefined,'A target outside the group is not a reorder');
  // Other groups' saved IDs are kept after this group; IDs of workers no longer recorded are dropped; no ID repeats.
  const next=json(reorder(group,['other-1','gpt','gone','other-2'],'gpt','run',false,['run','twin-a','twin-b','gpt','other-1','other-2']));
  assert.deepEqual(next,['gpt','run','twin-a','twin-b','other-1','other-2']);
  assert.equal(new Set(next).size,next.length);
});

test('worker order message carries unique agent IDs only', async()=>{
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  assert.deepEqual(parseClientMessage({type:'worker.order',order:['work-a','work-b'],extra:true}),{type:'worker.order',order:['work-a','work-b']});
  assert.deepEqual(parseClientMessage({type:'worker.order',order:[]}),{type:'worker.order',order:[]});
  for (const order of [['work-a','work-a'],['../escape'],[1],'work-a',undefined,Array.from({length:10_001},(_,index)=>'work-'+index)]) {
    assert.equal(parseClientMessage({type:'worker.order',order}),undefined,JSON.stringify(order)?.slice(0,40));
  }
});

test('control tab order validates all tabs and persists across screens and reopening', async()=>{
  const json=value=>JSON.parse(JSON.stringify(value));
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  const defaults=['performers','dashboard','flow','logs','docs','notes'];
  const order=['notes',...defaults.slice(0,-1)];
  assert.deepEqual(parseClientMessage({type:'control.tabs.order',order}),{type:'control.tabs.order',order});
  for(const bad of [[],order.slice(1),[...order,'unknown'],[...order.slice(0,-1),'notes'],'notes',undefined]) {
    assert.equal(parseClientMessage({type:'control.tabs.order',order:bad}),undefined);
  }
  const values=new Map();let fail=false;
  const orderStore={get:key=>values.get(key),async update(key,value){await settle();if(fail)throw new Error('Fixture tab storage failure');values.set(key,value);}};
  const f=editorFixture({orderStore});
  await f.windows.open('/projects/A');const first=f.panels.at(-1);first.send({type:'client.ready'});
  await f.windows.open('/projects/A',undefined,'dashboard');const dashboard=f.panels.at(-1);dashboard.send({type:'client.ready'});
  await f.windows.open('/projects/B');const other=f.panels.at(-1);other.send({type:'client.ready'});
  await settle();await settle();
  first.send({type:'control.tabs.order',order});for(let i=0;i<5;i++)await settle();
  assert.deepEqual(json(values.get('agentFactory.controlCenter.tabOrder')),{'/projects/A':order});
  for(const panel of [first,dashboard]) assert.deepEqual(json(panel.messages.find(message=>message.type==='control.tabs.order.result')),{type:'control.tabs.order.result',order});
  assert.equal(other.messages.some(message=>message.type==='control.tabs.order.result'),false);
  fail=true;dashboard.send({type:'control.tabs.order',order:defaults});for(let i=0;i<5;i++)await settle();
  assert.deepEqual(json(first.messages.at(-1)),{type:'control.tabs.order.result',order,error:'Fixture tab storage failure'});
  first.dispose();await f.windows.open('/projects/A');const reopened=f.panels.at(-1);reopened.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(reopened.messages.find(message=>message.type==='control.center.project').tabOrder),order);
  assert.deepEqual(f.actions,[]);f.windows.dispose();
});

test('domain order validates stable domain IDs and persists independently of worker order', async()=>{
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  const a='domain-aaaaaaaaaaaa', b='domain-bbbbbbbbbbbb', c='domain-cccccccccccc';
  assert.deepEqual(parseClientMessage({type:'domain.order',order:[b,a]}),{type:'domain.order',order:[b,a]});
  for(const order of [[a,a],['work-a'],['../escape'],[1],'domain-aaaaaaaaaaaa',undefined]) assert.equal(parseClientMessage({type:'domain.order',order}),undefined);
  const values=new Map();let fail=false;
  const orderStore={get:key=>values.get(key),async update(key,value){await settle();if(fail)throw new Error('Fixture storage failure');values.set(key,value);}};
  const json=value=>JSON.parse(JSON.stringify(value));
  const f=editorFixture({orderStore});await f.windows.open('/projects/A');const panel=f.panels[0];panel.send({type:'client.ready'});await settle();await settle();
  panel.send({type:'worker.order',order:['work-a','work-b']});
  panel.send(parseClientMessage({type:'domain.order',order:[b,a,c]}));
  panel.send(parseClientMessage({type:'domain.order',order:[c,b,a]}));
  for(let i=0;i<8;i++)await settle();
  assert.deepEqual(json(values.get('agentFactory.controlCenter.domainOrder')),{'/projects/A':[c,b,a]});
  assert.deepEqual(json(values.get('agentFactory.controlCenter.workerOrder')),{'/projects/A':['work-a','work-b']});
  assert.deepEqual(json(panel.messages.filter(message=>message.type==='domain.order.result')),[{type:'domain.order.result',order:[b,a,c]},{type:'domain.order.result',order:[c,b,a]}]);
  f.timers[0].callback();await settle();await settle();
  assert.deepEqual(json(panel.messages.filter(message=>message.type==='project.tasks').at(-1).domainOrder),[c,b,a]);
  fail=true;panel.send({type:'domain.order',order:[a,b,c]});for(let i=0;i<4;i++)await settle();
  assert.deepEqual(json(panel.messages.at(-1)),{type:'domain.order.result',order:[c,b,a],error:'Fixture storage failure'});
  fail=false;panel.dispose();await f.windows.open('/projects/A');const reopened=f.panels.at(-1);reopened.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(reopened.messages.find(message=>message.type==='project.tasks').domainOrder),[c,b,a]);
  await f.windows.open('/projects/B');const other=f.panels.at(-1);other.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(other.messages.find(message=>message.type==='project.tasks').domainOrder),[]);
  assert.deepEqual(f.actions,[],'Display order never edits domain membership, tasks or runs');
  f.windows.dispose();
});

test('control center saves worker order per project in host storage and restores it on refresh and reopen', async()=>{
  const values=new Map();let fail=false;const writes=[];
  const orderStore={get:key=>values.get(key),async update(key,value){if(fail)throw new Error('Fixture storage failure');await settle();writes.push(value);values.set(key,value);}};
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  const json=value=>JSON.parse(JSON.stringify(value));
  const f=editorFixture({orderStore});await f.windows.open('/projects/A');const panel=f.panels[0];panel.send({type:'client.ready'});await settle();await settle();
  const tasks=()=>json(panel.messages.filter(message=>message.type==='project.tasks').at(-1));
  assert.deepEqual(tasks().workerOrder,[],'No saved order yet');
  // Two quick drops are written in order; the last one is kept and returned.
  panel.send(parseClientMessage({type:'worker.order',order:['w-2','w-1']}));
  panel.send(parseClientMessage({type:'worker.order',order:['w-3','w-2','w-1']}));
  for (let index=0;index<6;index++) await settle();
  const results=json(panel.messages.filter(message=>message.type==='worker.order.result'));
  assert.deepEqual(results,[{type:'worker.order.result',order:['w-2','w-1']},{type:'worker.order.result',order:['w-3','w-2','w-1']}]);
  assert.deepEqual(json(values.get('agentFactory.controlCenter.workerOrder')),{'/projects/A':['w-3','w-2','w-1']});
  f.timers[0].callback();await settle();await settle();
  assert.deepEqual(tasks().workerOrder,['w-3','w-2','w-1'],'A periodic refresh carries the saved order');
  // A rejected (malformed) message never reaches storage.
  assert.equal(parseClientMessage({type:'worker.order',order:['w-1','w-1']}),undefined);
  // A failed write returns the kept order with the error.
  fail=true;panel.send({type:'worker.order',order:['w-1']});for (let index=0;index<4;index++) await settle();
  assert.deepEqual(json(panel.messages.at(-1)),{type:'worker.order.result',order:['w-3','w-2','w-1'],error:'Fixture storage failure'});
  fail=false;
  // Closing and reopening the tab restores the order; another project has its own (empty) order.
  panel.dispose();
  await f.windows.open('/projects/A');const reopened=f.panels.at(-1);reopened.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(reopened.messages.find(message=>message.type==='project.tasks').workerOrder),['w-3','w-2','w-1']);
  await f.windows.open('/projects/B');const other=f.panels.at(-1);other.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(other.messages.find(message=>message.type==='project.tasks').workerOrder),[]);
  other.send({type:'worker.order',order:['b-1']});for (let index=0;index<4;index++) await settle();
  assert.deepEqual(json(values.get('agentFactory.controlCenter.workerOrder')),{'/projects/A':['w-3','w-2','w-1'],'/projects/B':['b-1']});
  // Ordering touches no task, run or domain action.
  assert.deepEqual(f.actions,[]);
  f.windows.dispose();
  // Without host storage the tab is told the order cannot be saved.
  const bare=editorFixture();await bare.windows.open('/projects/A');bare.panels[0].send({type:'client.ready'});await settle();
  bare.panels[0].send({type:'worker.order',order:['w-1']});for (let index=0;index<4;index++) await settle();
  assert.match(bare.panels[0].messages.at(-1).error,/unavailable/);assert.deepEqual(json(bare.panels[0].messages.at(-1).order),[]);
  bare.windows.dispose();
});

test('every worker belongs to a real domain: legacy and missing memberships need the Human, recorded names only suggest', async()=>{
  const context={Intl,Date};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const membership=context.AgentFactoryChat.maestroMembership;
  const plain=value=>JSON.parse(JSON.stringify(value));
  const registry={revision:3,domains:[{id:'domain-aaaaaaaaaaaa',name:'Extension UI',aliases:['Extension']},{id:'domain-bbbbbbbbbbbb',name:'Docs',aliases:[]},
    {id:'domain-cccccccccccc',name:'미분류',provisional:true,aliases:[]}],
    assignments:{'work-placed':{domainId:'domain-bbbbbbbbbbbb',setBy:{actor:'human'}},'work-null':{domainId:null,setBy:{actor:'human'}},
      'work-gone':{domainId:'domain-ffffffffffff',setBy:{actor:'ai'}},'work-unnamed':{domainId:'domain-cccccccccccc',setBy:{actor:'human'}}}};
  assert.deepEqual(plain(membership(registry,'work-placed','Extension')),{state:'placed',domainId:'domain-bbbbbbbbbbbb',name:'Docs',setBy:{actor:'human'}},'A real membership wins over the record');
  assert.deepEqual(plain(membership(registry,'work-null','Extension')),{state:'required',reason:'legacy-unclassified',suggestion:{domainId:'domain-aaaaaaaaaaaa',name:'Extension UI'}},'Legacy null is not placed; its record only suggests');
  assert.deepEqual(plain(membership(registry,'work-gone')),{state:'required',reason:'missing-domain'},'A domain ID no longer listed is not a membership');
  assert.deepEqual(plain(membership(registry,'work-unnamed','미분류')),{state:'required',reason:'unnamed-domain',unnamedDomainId:'domain-cccccccccccc',suggestion:{name:'미분류'}},'A legacy unnamed domain is not a real one');
  assert.deepEqual(plain(membership(registry,'work-new',' Runtime ')),{state:'required',reason:'missing',suggestion:{name:'Runtime'}},'An unlisted recorded name is offered for creation');
  assert.deepEqual(plain(membership(registry,'work-new')),{state:'required',reason:'missing'});
  assert.deepEqual(plain(membership({revision:0,domains:[],assignments:{}},'work-first')),{state:'required',reason:'missing'},'With no domains yet, nothing is placed');
});

test('worker visibility is display-only, serialized per project and restored after reopening', async()=>{
  const values=new Map();let fail=false;
  const orderStore={get:key=>values.get(key),async update(key,value){if(fail)throw new Error('Fixture visibility storage failure');await settle();values.set(key,value);}};
  const {parseClientMessage}=await importTypeScript('src/protocol/validator.ts');
  const json=value=>JSON.parse(JSON.stringify(value));
  const f=editorFixture({orderStore});
  await f.windows.open('/projects/A');const panel=f.panels[0];panel.send({type:'client.ready'});await settle();await settle();
  const message=(agentId,hidden)=>parseClientMessage({type:'worker.visibility',agentId,hidden});
  for(const bad of [{agentId:'../escape',hidden:true},{agentId:'a',hidden:'true'},{agentId:'a'}]) assert.equal(parseClientMessage({type:'worker.visibility',...bad}),undefined);
  panel.send(message('running-worker',true));panel.send(message('other-worker',true));
  for(let i=0;i<6;i++)await settle();
  assert.deepEqual(json(values.get('agentFactory.controlCenter.hiddenWorkers')),{'/projects/A':['running-worker','other-worker']});
  assert.deepEqual(json(panel.messages.filter(m=>m.type==='worker.visibility.result').at(-1)),{type:'worker.visibility.result',hiddenWorkers:['running-worker','other-worker']});
  // Failure retains both workers; the UI can retry without touching runtime state.
  fail=true;panel.send(message('running-worker',false));for(let i=0;i<4;i++)await settle();
  assert.deepEqual(json(panel.messages.at(-1)),{type:'worker.visibility.result',hiddenWorkers:['running-worker','other-worker'],error:'Fixture visibility storage failure'});
  fail=false;panel.dispose();await f.windows.open('/projects/A');const reopened=f.panels.at(-1);reopened.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(reopened.messages.find(m=>m.type==='project.tasks').hiddenWorkers),['running-worker','other-worker']);
  await f.windows.open('/projects/B');const other=f.panels.at(-1);other.send({type:'client.ready'});await settle();await settle();
  assert.deepEqual(json(other.messages.find(m=>m.type==='project.tasks').hiddenWorkers),[]);
  other.send(message('running-worker',true));reopened.send(message('running-worker',false));for(let i=0;i<6;i++)await settle();
  assert.deepEqual(json(values.get('agentFactory.controlCenter.hiddenWorkers')),{'/projects/A':['other-worker'],'/projects/B':['running-worker']});
  assert.equal(f.prompts.length,0,'Display preferences do not invoke destructive confirmations');
  f.windows.dispose();
});

test('worker sub-area display uses a recorded area distinct from its group and never invents one from the title',async()=>{
  const context={};runInNewContext(await readFile(new URL('../../static/js/chat/maestro.js',import.meta.url),'utf8'),context);
  const row=(domain,domainName)=>({agentId:'worker-area',entry:{id:'flow-area',status:'completed'},task:{id:'task-area',title:'작업 목록 검사기 시험 범위 확장',...(domain?{domain}:{}),allocation:{profile:{id:'work'}}},domain:'group-area',domainName,status:'completed',at:'2026-10-12T15:52:00Z'});
  const index=values=>context.AgentFactoryChat.maestroWorkerIndex(values)[0];
  assert.equal(index([row('작업 목록','통제 화면')]).responsibility,'작업 목록');
  assert.equal(index([row('작업 조율','작업 조율')]).responsibility,'');
  assert.equal(index([row(undefined,'작업 조율')]).responsibility,'','A meaningful task title does not supply a missing sub-area');
});

test('control logs open the exact selected run and bind reads to the panel project, with explicit errors', async () => {
  const f = editorFixture(), reads = [];
  const team = { async roster() { return { status: 'ok', workers: [] }; }, async history() { return { status: 'ok' }; }, async runDocument() {},
    async logRuns(root) { reads.push({ root }); return { runs: [{ agentId: 'work-one', runId: 'run-old' }], issues: [] }; },
    async runLogs(root, query) { reads.push({ root, query }); if (query.search === 'fail') throw new Error('read denied'); return { rows: [], total: 0, issues: [{ source: 'trace.jsonl', status: 'missing' }] }; } };
  const windows = new f.windows.constructor({ localResourceRoots: [], async render() { return '<html>Center</html>'; } }, async () => [], async () => {}, undefined, undefined, undefined, undefined, team);
  await windows.showLogs('/projects/logs', { agentId: 'work-one', runId: 'run-old' });
  const panel = f.panels.at(-1); panel.send({ type: 'client.ready' });
  for (let i = 0; i < 4; i++) await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(panel.messages.find(value => value.type === 'control.logs.selection').selection)), { agentId: 'work-one', runId: 'run-old' });
  panel.send({ type: 'logs.runs.request', requestId: 1 });
  panel.send({ type: 'logs.read.request', requestId: 2, projectRoot: '/projects/other', query: { agentId: 'work-one', runId: 'run-old' } });
  for (let i = 0; i < 4; i++) await settle();
  assert.ok(reads.every(read => read.root === '/projects/logs'));
  assert.equal(reads.at(-1).query.runId, 'run-old');
  assert.equal(panel.messages.find(value => value.type === 'logs.page' && value.requestId === 2).issues[0].status, 'missing');
  panel.send({ type: 'usage.request', requestId: 8, projectRoot: '/projects/other' });
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(reads.at(-1).root, '/projects/logs');
  assert.equal(panel.messages.find(value => value.type === 'usage.report' && value.requestId === 8).runs[0].runId, 'run-old');
  panel.send({ type: 'logs.read.request', requestId: 3, query: { search: 'fail' } });
  for (let i = 0; i < 4; i++) await settle();
  assert.match(panel.messages.find(value => value.type === 'logs.page' && value.requestId === 3).error, /read denied/);
  const count = reads.length; panel.send({ type: 'logs.read.request', requestId: 4, query: { agentId: '../other' } }); await settle(); assert.equal(reads.length, count);
  panel.send({ type: 'client.ready' });
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(panel.messages.filter(value => value.type === 'control.logs.selection').length, 1, 'Reload does not override saved filters with an already delivered card navigation');
  await windows.showLogs('/projects/logs', { agentId: 'work-one', runId: 'run-next' });
  assert.equal(panel.messages.filter(value => value.type === 'control.logs.selection').at(-1).selection.runId, 'run-next', 'A new card navigation still takes effect');
  windows.dispose(); f.windows.dispose();
});

test('dashboard account reads use host-owned authentication and preserve request identity', async () => {
  const f=editorFixture(),calls=[];
  const observation={provider:'codex',status:'ok',windows:[{id:'codex/10080',label:'codex',durationMinutes:10080,usedPercent:2}],checkedAt:'2026-10-18T09:05:00Z'};
  const windows=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>[],async()=>{},...Array(9).fill(undefined),async force=>{calls.push(force);return [observation];});
  await windows.open('/projects/account',undefined,'dashboard');
  const panel=f.panels.at(-1);panel.send({type:'client.ready'});
  panel.send({type:'usage.account.request',requestId:71,force:true,token:'ignored',credentialPath:'/evil'});
  for(let i=0;i<4;i++)await settle();
  assert.deepEqual(calls,[true]);
  const report=panel.messages.find(value=>value.type==='usage.account.report');
  assert.equal(report.requestId,71);assert.deepEqual(report.accounts,[observation]);
  windows.dispose();
  let complete;
  const cachedReader=async()=>new Promise(resolve=>{complete=resolve;});
  cachedReader.snapshot=async()=>[observation];
  const restored=new f.windows.constructor({localResourceRoots:[],async render(){return '<html>Center</html>';}},async()=>[],async()=>{},...Array(9).fill(undefined),cachedReader);
  await restored.open('/projects/account',undefined,'dashboard');
  const reopened=f.panels.at(-1);reopened.send({type:'client.ready'});reopened.send({type:'usage.account.request',requestId:72});
  for(let i=0;i<4;i++)await settle();
  const interim=reopened.messages.filter(value=>value.type==='usage.account.report');
  assert.equal(interim.length,1);assert.equal(interim[0].refreshing,true);assert.equal(interim[0].requestId,72);assert.deepEqual(interim[0].accounts,[observation]);
  complete([{...observation,windows:[{...observation.windows[0],usedPercent:7}]}]);
  for(let i=0;i<4;i++)await settle();
  const final=reopened.messages.filter(value=>value.type==='usage.account.report').at(-1);
  assert.notEqual(final.refreshing,true);assert.equal(final.requestId,72);assert.equal(final.accounts[0].windows[0].usedPercent,7);
  restored.dispose();
});

test('notes center reuses stored notes, preserves revisions and binds insertion and draft handoff to the source chat', async () => {
  const { NoteStore } = await importTypeScript('src/infrastructure/vscode/settings/note-store.ts');
  const memory = () => { const values = new Map(); return { keys: () => [...values.keys()], get: key => values.get(key), async update(key, value) { values.set(key, value); } }; };
  const store = new NoteStore(memory(), memory());
  const existing = await store.save('workspace', { id: 'existing', title: 'Keep', body: 'Existing body', revision: 0 });
  const inserted = [], accepted = [];
  const f = editorFixture({ notes: { store, async insert(...args) { inserted.push(args); if (args[1] === 'fail') throw new Error('Chat closed'); }, async draftAccepted(...args) { accepted.push(args); } } });
  const draft = { id: 'recovered', scope: 'workspace', title: 'Draft', body: 'Unsaved', revision: 0 };
  await f.windows.showNotes('/projects/A', { sourceChatId: 'chat-a', chatTitle: 'Chat A', draft });
  const panel = f.panels[0];
  assert.equal(panel.messages.some(message => message.type === 'control.notes.open'), false);
  panel.send({ type: 'client.ready' }); await settle();
  assert.equal(panel.messages.find(message => message.type === 'control.notes.open').draft.body, 'Unsaved');
  panel.send({ type: 'notes.draft.accepted', id: 'other', scope: 'workspace' }); await settle();
  assert.equal(accepted.length, 0);
  panel.send({ type: 'notes.draft.accepted', id: draft.id, scope: draft.scope }); await settle();
  assert.equal(accepted[0][0], 'chat-a');
  const opens = panel.messages.filter(message => message.type === 'control.notes.open').length;
  panel.send({ type: 'client.ready' }); await settle();
  assert.equal(panel.messages.filter(message => message.type === 'control.notes.open').length, opens);
  panel.send({ type: 'notes.list', scope: 'workspace' }); await settle();
  assert.equal(panel.messages.findLast(message => message.type === 'notes.list.result').notes[0].body, existing.body);
  panel.send({ type: 'notes.folder.create', scope: 'workspace', parent: '', name: 'New folder', requestId: 'create-one' }); await settle();
  assert.equal(panel.messages.findLast(message => message.type === 'notes.list.result').folder, 'New folder');
  panel.send({ type: 'notes.folder.rename', scope: 'workspace', folder: 'New folder', name: 'Renamed', requestId: 'rename-one' }); await settle();
  assert.equal(panel.messages.findLast(message => message.type === 'notes.list.result').folder, 'Renamed');
  panel.send({ type: 'notes.save', scope: 'workspace', note: { ...existing, body: 'Updated', folder: 'Renamed' } }); await settle();
  assert.equal(panel.messages.findLast(message => message.type === 'notes.save.result').note.revision, 2);
  panel.send({ type: 'notes.save', scope: 'workspace', note: existing }); await settle();
  assert.ok(panel.messages.findLast(message => message.type === 'notes.save.result').error);
  assert.equal((await store.list('workspace'))[0].body, 'Updated');
  assert.equal((await store.list('global')).length, 0);
  panel.send({ type: 'notes.insert', text: 'To composer only', requestId: 'insert-one' }); await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(inserted[0])), ['/projects/A', 'To composer only', 'chat-a', []]);
  panel.send({ type: 'notes.insert', text: 'fail', requestId: 'insert-two' }); await settle();
  assert.match(panel.messages.findLast(message => message.type === 'notes.insert.result').error, /Chat closed/);
  assert.equal(f.actions.length, 0);
  await f.windows.open('/projects/B');
  f.panels[1].send({ type: 'notes.insert', text: 'Choose a chat', requestId: 'insert-three' }); await settle();
  assert.deepEqual(inserted[2].slice(0, 3), ['/projects/B', 'Choose a chat', undefined]);
  assert.equal(inserted[2][3].length, 0);
  f.windows.dispose();
});
