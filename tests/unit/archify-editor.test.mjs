import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { fixture, waitFor } from '../support/archify-editor-fixture.mjs';
const { ArchifyClient, ArchifyRenderError } = await importTypeScript('src/infrastructure/agent-factory/projects/archify-client.ts');
const { archifyProblems, jsonPointerOffset, jsonSyntaxOffset } = await importTypeScript('src/infrastructure/vscode/windows/archify-problems.ts');

/** The pinned viewer's script layout: one JSON block and two inline scripts, around a toolbar. */
const official=title=>`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{}</style><script>/*theme*/</script></head><body>`
  +`<div class="toolbar" role="toolbar" aria-label="Diagram actions"><div class="toolbar-group"></div></div><div class="diagram-container"><svg viewBox="0 0 640 240"></svg></div>`
  +`<script id="archify-i18n-data" type="application/json">{}</script><script>var Archify = {};</script></body></html>`;
const diagram=title=>({title,type:'architecture',svg:'<svg viewBox="0 0 640 240"></svg>',styles:'',html:official(title)});
const viewerConfig=html=>JSON.parse(/<script type="application\/json" id="agent-factory-archify">(.*?)<\/script>/.exec(html)[1]);
const KEY='agentFactory.archify.viewStates';

test('manifest opts in only dedicated suffixes and provider keeps source/CSP boundaries', async()=>{
  const meta=JSON.parse(await readFile('package.json','utf8'));
  const editor=meta.contributes.customEditors.find(item=>item.viewType==='agentFactory.archify');
  assert.equal(editor.priority,'default');
  assert.deepEqual(editor.selector.map(item=>item.filenamePattern),['*.archify.json','*.architecture.json','*.sequence.json','*.erd.json']);
  const host=fixture({preview:async()=>diagram('sample')});
  const context={extensionUri:host.uri(resolve('.')),extensionMode:1,extension:{packageJSON:{version:meta.version}},subscriptions:[],workspaceState:{get:()=>undefined,update:async()=>{}}};
  host.exports.ArchifyEditor.register(context);
  assert.equal(host.registrations[0][0],editor.viewType);
  assert.equal(host.registrations[0][2].supportsMultipleEditorsPerDocument,true);
  context.subscriptions.forEach(item=>item.dispose());
  assert.equal(host.exports.isArchifyFile('/tmp/ordinary.json'),false);
  const document={uri:host.uri('/tmp/model.architecture.json'),getText:()=>'{"diagram_type":"architecture"}'};
  await host.provider.resolveCustomTextEditor(document,host.panel);
  assert.match(host.panel.webview.html,/default-src 'none'/);
  assert.match(host.panel.webview.html,/connect-src 'none'/);
  assert.equal(host.panel.webview.options.localResourceRoots.length,1);
  assert.equal(host.panel.webview.options.localResourceRoots[0].fsPath,join(resolve('.'),'static'));
  host.send({type:'source'}); await waitFor(()=>host.commands.length);
  assert.deepEqual(host.commands[0],['vscode.openWith',document.uri,'default',2]);
  // The rendered diagram replaces the status page with the official viewer under a nonce-only script policy.
  host.send({type:'ready'}); await waitFor(()=>host.panel.webview.html.includes('agent-factory-archify'));
  const html=host.panel.webview.html, nonce=/script-src 'nonce-([^']+)'/.exec(html)[1];
  for(const policy of ["default-src 'none'","connect-src 'none'","frame-src 'none'","font-src data:","img-src data: blob:"]) assert.ok(html.includes(policy),policy);
  assert.doesNotMatch(html,/'unsafe-eval'|script-src[^;]*'unsafe-inline'/);
  assert.equal((html.match(new RegExp(`<script nonce="${nonce}"`,'g'))||[]).length,4);
  assert.match(html,/<script id="archify-i18n-data" type="application\/json">/);
  assert.match(html,/<div class="toolbar" role="toolbar"[^>]*><div class="toolbar-group agent-factory-actions"/);
  assert.match(html,/src="https:\/\/resources\.test[^"]*static\/js\/archify-viewer\.js"/);
  assert.match(html,/src="https:\/\/resources\.test[^"]*static\/js\/archify-problems\.js"/);
  assert.deepEqual(viewerConfig(html),{theme:'light',state:null});
  host.dispose();assert.equal(host.listenerCount(),0);
});

test('viewer document refuses renderer output whose script layout is not the pinned one', async()=>{
  const host=fixture({preview:async()=>diagram('x')});
  const page={nonce:'n',cspSource:'c',bridgeUri:'b.js',problemsUri:'p.js',styleUri:'s.css',config:{note:'</script><script>alert(1)</script>'}};
  const html=host.exports.archifyViewerHtml(official('ok'),page);
  // Config text cannot close its JSON block.
  assert.doesNotMatch(html,/<\/script><script>alert/);
  assert.deepEqual(viewerConfig(html),page.config);
  for(const broken of [official('<script>alert(1)</script>'),official('x').replace('<div class="toolbar" role="toolbar" aria-label="Diagram actions">',''),
    official('x').replace('<svg ','<svg onload="x" ').replace('</svg>','<script src="https://example.test/x.js"></script></svg>')]) {
    assert.throws(()=>host.exports.archifyViewerHtml(broken,page),/pinned renderer layout/);
  }
});

test('ERD uses the bundled validator and viewer, refreshes on save, and keeps source access', async()=>{
  const client=new ArchifyClient(async()=>({script:resolve('../plugin/scripts/archify.py'),python:'python3',environment:process.env}));
  client.install=async()=>{throw new Error('ERD must not download the official renderer');};
  let data=JSON.parse(await readFile('../docs/artifact/diagram/user-order__v1.erd.json','utf8'));
  const host=fixture(client);
  const document={uri:host.uri('/project/docs/artifact/diagram/example.erd.json'),getText:()=>JSON.stringify(data)};
  try {
    await host.provider.resolveCustomTextEditor(document,host.panel);
    host.send({type:'ready'});await waitFor(()=>host.panel.webview.html.includes('data-erd-viewer'));
    assert.match(host.panel.webview.html,/img-src data:/);
    const scripts=[...host.panel.webview.html.matchAll(/src="([^"]+)"/g)].map(match=>match[1]);
    assert.ok(scripts.every(src=>src.startsWith('https://resources.test'+join(resolve('.'),'static'))));
    host.send({type:'ready'});await waitFor(()=>host.messages.some(m=>m.type==='diagram'));
    assert.equal(host.messages.at(-1).diagramType,'erd');assert.match(host.messages.at(-1).svg,/user_id/);
    data.meta.title='변경된 ERD';host.save(document);
    await waitFor(()=>host.messages.some(m=>m.type==='diagram'&&m.title===data.meta.title));
    host.send({type:'source'});await waitFor(()=>host.commands.length);
    assert.deepEqual(host.commands[0],['vscode.openWith',document.uri,'default',2]);
    // A failed save keeps the drawn ERD page and posts the findings to it.
    data.relationships[0].to='missing';host.save(document);
    await waitFor(()=>host.messages.some(m=>m.type==='error'));
    assert.ok(host.panel.webview.html.includes('data-erd-viewer'));
    assert.match(host.messages.at(-1).problems[0].message,/Unknown entity/);
    assert.match(host.problems.get(document.uri.toString())[0].message,/Unknown entity/);
  } finally {host.dispose();client.dispose();}
});

test('save coalescing discards stale preview, skips unrelated files, and retains source access on errors', async()=>{
  let text='{"diagram_type":"architecture"}', release;
  const renders=[];
  const host=fixture({preview:async(value,viewer)=>{assert.equal(viewer,true);renders.push(value);if(renders.length===1)await new Promise(resolve=>{release=resolve;});return diagram(value);}});
  const document={uri:host.uri('/tmp/model.archify.json'),getText:()=>text};
  await host.provider.resolveCustomTextEditor(document,host.panel);
  host.send({type:'ready'});await waitFor(()=>release);
  text='{"diagram_type":"sequence"}';host.save(document);release();
  await waitFor(()=>host.htmls.some(html=>html.includes('agent-factory-archify')));
  const viewers=host.htmls.filter(html=>html.includes('agent-factory-archify'));
  assert.equal(viewers.length,1);assert.ok(viewers[0].includes(`<title>${text}</title>`));
  const count=renders.length;host.save({uri:host.uri('/tmp/ordinary.json')});assert.equal(renders.length,count);
  // An error keeps the drawn viewer and posts the findings to it; the JSON's own faults reach the Problems panel.
  const pages=host.htmls.length;
  text='{\n  "diagram_type": ,\n}';host.save(document);await waitFor(()=>host.messages.at(-1).type==='error');
  assert.equal(host.htmls.length,pages);assert.ok(host.panel.webview.html.includes('agent-factory-archify'));
  assert.equal(host.messages.at(-1).problems[0].line,2);
  assert.equal(host.problems.get(document.uri.toString())[0].range.start.line,1);
  host.send({type:'source'});assert.equal(host.commands.length,1);
  text='{\n  "diagram_type": "workflow"\n}';host.save(document);await waitFor(()=>host.messages.at(-1).problems?.[0]?.message.includes('diagram_type'));
  assert.equal(host.messages.at(-1).problems[0].line,2);
  // The finding's line opens the JSON there; lines outside the document are ignored.
  host.send({type:'reveal',line:2,column:3});host.send({type:'reveal',line:99});await waitFor(()=>host.commands.length===2);
  assert.deepEqual(host.commands[1].slice(0,3),['vscode.openWith',document.uri,'default']);
  assert.deepEqual(host.commands[1][3].selection.start,{line:1,character:2});assert.equal(host.commands[1][3].viewColumn,2);
  assert.equal(renders.length,count);
  // Workspace trust is a host condition, not a fault in the JSON: the Problems entry is withdrawn.
  host.vscode.workspace.isTrusted=false;host.send({type:'refresh'});await waitFor(()=>host.messages.at(-1).problems?.[0]?.message.includes('신뢰'));
  assert.equal(host.problems.has(document.uri.toString()),false);
  assert.equal(renders.length,count);
  host.vscode.workspace.isTrusted=true;text='{"diagram_type":"architecture"}';host.send({type:'refresh'});await waitFor(()=>host.htmls.length>pages);
  assert.equal(host.problems.has(document.uri.toString()),false);host.dispose();
});

test('view state is validated, kept per diagram, bounded, and seeded into the next viewer', async()=>{
  const memento=new Map();
  const open=async(path,themeKind=1)=>{
    const host=fixture({preview:async()=>diagram(path)},{memento,themeKind});
    const document={uri:host.uri(path),getText:()=>'{"diagram_type":"architecture"}'};
    await host.provider.resolveCustomTextEditor(document,host.panel);host.send({type:'ready'});
    await waitFor(()=>host.panel.webview.html.includes('agent-factory-archify'));
    return {host,document};
  };
  const a=await open('/tmp/a.architecture.json');
  const state={hash:'#focus=renderer&reach=downstream',camera:{scale:2,cx:500,cy:200,mode:'manual'}};
  a.host.send({type:'view.state',state});
  await waitFor(()=>memento.get(KEY)?.['file:///tmp/a.architecture.json']);
  for(const bad of [{hash:'#x" onload="y',camera:state.camera},{hash:'',camera:{...state.camera,cx:'1'}},{hash:'',camera:{...state.camera,mode:'<b>'}},{hash:'#'+'a'.repeat(3000),camera:state.camera},null]) a.host.send({type:'view.state',state:bad});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(memento.get(KEY)['file:///tmp/a.architecture.json'].state,state);
  a.host.dispose();
  // A different diagram starts without that state; the dark theme reaches the viewer config.
  const b=await open('/tmp/b.sequence.json',2);
  assert.deepEqual(viewerConfig(b.host.panel.webview.html),{theme:'dark',state:null});
  b.host.send({type:'view.state',state:{hash:'',camera:{scale:1.25,cx:10,cy:20,mode:'manual'}}});
  await waitFor(()=>memento.get(KEY)?.['file:///tmp/b.sequence.json']);
  b.host.dispose();
  // Reopening the first diagram seeds its own saved state into the viewer.
  const again=await open('/tmp/a.architecture.json');
  assert.deepEqual(viewerConfig(again.host.panel.webview.html).state,state);
  // Scale is clamped to the viewer's range; the store keeps the newest 100 diagrams.
  for(let index=0;index<105;index++) again.host.send({type:'view.state',state:{hash:'',camera:{scale:9,cx:index,cy:0,mode:'manual'}}});
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(memento.get(KEY)['file:///tmp/a.architecture.json'].state.camera.scale,3);
  const many=fixture({preview:async()=>diagram('m')},{memento});
  for(let index=0;index<105;index++){
    const document={uri:many.uri(`/tmp/m${index}.archify.json`),getText:()=>'{"diagram_type":"architecture"}'};
    const host=fixture({preview:async()=>diagram('m')},{memento});
    await host.provider.resolveCustomTextEditor(document,host.panel);host.send({type:'ready'});
    await waitFor(()=>host.panel.webview.html.includes('agent-factory-archify'));
    host.send({type:'view.state',state:{hash:'',camera:{scale:1,cx:index,cy:0,mode:'overview'}}});
    await waitFor(()=>memento.get(KEY)?.[`file:///tmp/m${index}.archify.json`]);
    await new Promise(resolve=>setTimeout(resolve,1));
    host.dispose();
  }
  assert.equal(Object.keys(memento.get(KEY)).length,100);
  assert.ok(memento.get(KEY)['file:///tmp/m104.archify.json']);
  again.host.dispose();
});

test('viewer exports become a save dialog beside the JSON; only safe names and byte data are accepted', async()=>{
  const host=fixture({preview:async()=>diagram('export')});
  const document={uri:host.uri('/tmp/diagrams/model.architecture.json'),getText:()=>'{"diagram_type":"architecture"}'};
  await host.provider.resolveCustomTextEditor(document,host.panel);
  // Before the viewer is shown, exports are ignored.
  host.send({type:'export',filename:'early.svg',data:new Uint8Array([1])});
  host.send({type:'ready'});await waitFor(()=>host.panel.webview.html.includes('agent-factory-archify'));
  host.send({type:'export',filename:'local-path.svg',data:new Uint8Array([60,115,118,103])});
  await waitFor(()=>host.writes.length===1);
  assert.equal(host.dialogs.length,1);assert.equal(host.dialogs[0].defaultUri.fsPath,'/tmp/diagrams/local-path.svg');
  assert.deepEqual([...host.writes[0][1]],[60,115,118,103]);
  host.send({type:'export',filename:'card.png',data:new Uint8Array([137,80,78,71]).buffer});
  await waitFor(()=>host.writes.length===2);
  for(const filename of ['../escape.svg','/abs.svg','.hidden','a\\b.svg',42]) host.send({type:'export',filename,data:new Uint8Array([1])});
  host.send({type:'export',filename:'text.svg',data:'not bytes'});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(host.dialogs.length,2);assert.equal(host.writes.length,2);
  host.dispose();
});

test('shared diagram originals export to their representation domain', async()=>{
  const host=fixture({preview:async()=>diagram('export')});
  const document={uri:host.uri('/tmp/project/docs/artifact/diagram/model.architecture.json'),getText:()=>'{"diagram_type":"architecture"}'};
  await host.provider.resolveCustomTextEditor(document,host.panel);
  host.send({type:'ready'});await waitFor(()=>host.panel.webview.html.includes('agent-factory-archify'));
  for(const [filename,domain] of [['image.svg','media'],['image.png','media'],['report.pdf','output'],['view.html','interactive'],['model.archify.json','diagram']]) {
    const count=host.writes.length;
    host.send({type:'export',filename,data:new Uint8Array([1])});
    await waitFor(()=>host.writes.length===count+1);
    assert.equal(host.dialogs.at(-1).defaultUri.fsPath,`/tmp/project/docs/artifact/${domain}/${filename}`);
  }
  host.dispose();
});

test('file-open lifecycle auto-installs pinned renderer and opens the official viewer for both types without modifying files', async t=>{
  const client=new ArchifyClient(async()=>({script:resolve('../plugin/scripts/archify.py'),python:'python3',environment:process.env}));
  t.after(()=>client.dispose());
  const root=await mkdtemp(join(tmpdir(),'archify-open-check-'));t.after(()=>rm(root,{recursive:true,force:true}));
  for(const type of ['architecture','sequence']){
    const data=JSON.parse(await readFile(`../docs/artifact/diagram/${type==='architecture'?'local-path__v1.architecture':'render-flow__v1.sequence'}.json`,'utf8'));
    const original=JSON.stringify(data);const file=join(root,`한글 $(touch injected).${type}.json`);await writeFile(file,original);
    const host=fixture(client);const document={uri:host.uri(file),getText:()=>original};
    await host.provider.resolveCustomTextEditor(document,host.panel);host.send({type:'ready'});
    await waitFor(()=>host.panel.webview.html.includes('agent-factory-archify')||host.messages.some(m=>m.type==='error'));
    assert.equal(host.messages.find(m=>m.type==='error'),undefined);
    const html=host.panel.webview.html;
    assert.match(html,type==='architecture'?/JSON 원본/:/공식 스키마 검증/);
    for(const marker of ['Archify.view = (function','Archify.focus = (function','Archify.exportMenu','data-view="in"','agent-factory-refresh']) assert.ok(html.includes(marker),marker);
    assert.equal(await readFile(file,'utf8'),original);host.dispose();
  }
  assert.equal((await readdir(root)).length,2);
  // The pinned renderer leaves system temp as soon as the client is disposed, before the host can exit.
  const installed=[...client.roots];assert.equal(installed.length,1);
  client.dispose();await assert.rejects(readdir(installed[0]),{code:'ENOENT'});
});

test('render findings point at the JSON: pointer paths, collection entries, quoted names and syntax positions', ()=>{
  const text=JSON.stringify({diagram_type:'architecture',meta:{title:'a/b'},components:[{id:'user',label:'사용자님과 대화 창구'},{id:'v',type:'backend'}],
    connections:[{id:'c',from:'user',to:'nobody'}],'a/b':{'~x':1}},null,2);
  const at=(pointer)=>{const found=jsonPointerOffset(text,pointer);return found&&text.slice(found.offset,found.offset+found.length);};
  assert.equal(at('/components/1/type'),'"backend"');
  assert.equal(at('/components/0'),'{');
  assert.equal(at('/a~1b/~0x'),'1');
  assert.equal(at('/components/5'),undefined);assert.equal(at('/missing'),undefined);
  const line=needle=>text.split('\n').findIndex(row=>row.includes(needle));
  const report=archifyProblems(new ArchifyRenderError('x',[
    {code:'schema/enum',message:'/components/1/type must be equal to one of the allowed values',subject:{path:'/components/1/type'}},
    {code:'clean-flow/edge-through-node',message:'connections[0] crosses',subject:{collection:'connections',index:0}},
    {code:'layout/constraint',message:'Label "사용자님과 대화 창구" (~132px) is wider than component "user" (120px)',subject:{}},
    {code:'layout/constraint',message:'Connection "nobody" references unknown target "nobody".',subject:{}},
    {code:'layout/constraint',message:'Nothing to point at.'}]),text);
  assert.equal(report.content,true);
  assert.deepEqual(report.problems.map(problem=>problem.span?.line),[line('"backend"'),line('"connections"')+1,line('대화 창구'),line('"nobody"'),undefined]);
  const label=report.problems[2].span;assert.equal(text.split('\n')[label.line].slice(label.character,label.endCharacter),'"사용자님과 대화 창구"');
  let syntax;try{JSON.parse('{\n  "a": ,\n}');}catch(error){syntax=error;}
  const parsed=archifyProblems(syntax,'{\n  "a": ,\n}');
  assert.equal(parsed.problems[0].span.line,1);assert.match(parsed.summary,/JSON 문법/);
  assert.equal(archifyProblems(new Error('plain'),'').problems[0].span,undefined);
  // The bundled ERD validator names paths such as relationships[0].to in plain messages.
  const erd=JSON.stringify({relationships:[{id:'r',to:'missing'}]},null,2);
  const plain=archifyProblems(new Error('Unknown entity at relationships[0].to: missing'),erd).problems[0];
  assert.equal(erd.split('\n')[plain.span.line].trim(),'"to": "missing"');
  for(const [source,offset] of [['{"a":1}',undefined],['{"a":1,}',7],['[1,2',4],['{"a":"x\\q"}',8],['{"a":1} x',8]]) assert.equal(jsonSyntaxOffset(source),offset,source);
});

test('the source editor validates architecture and sequence JSON against the schemas of the pinned renderer', async()=>{
  const meta=JSON.parse(await readFile('package.json','utf8'));
  const lock=JSON.parse(await readFile('../plugin/runtime/system/archify-lock.json','utf8'));
  assert.deepEqual(meta.contributes.jsonValidation.map(item=>[item.fileMatch,item.url]),['architecture','sequence'].map(type=>[`*.${type}.json`,
    `https://raw.githubusercontent.com/tt-a1i/archify/${lock.commit}/archify/schemas/${type}.schema.json`]));
});
