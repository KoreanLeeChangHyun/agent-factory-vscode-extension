const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const { settleSettings, revealSetting, horizontalOverflow } = require('./settings-fit.cjs');

// The shared set editor now lives in Control Home, separate from the conversation.
// Keep both real surfaces alive so changes cannot silently overwrite the chat copy.
async function presetSurfaces(chat) {
  let home;
  const errors = [];
  const snapshots = new Map();
  const send = async (target, data) => {
    await target.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await target.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  return {
    chat, errors,
    async emit(target, data) {
      if (['host.initialize', 'models.list', 'agent.defaults'].includes(data.type)) snapshots.set(data.type, data);
      await send(target, data);
      if (home && target !== home && ['models.list', 'agent.defaults'].includes(data.type)) await send(home, data);
      if (target !== chat && data.type === 'agent.defaults') await send(chat, data);
    },
    async open() {
      if (!home) {
        home = await chat.context().browser().newPage();
        home.on('pageerror', error => errors.push(error.message));
        await home.addInitScript(() => {
          window.saved = {}; window.sentMessages = [];
          window.acquireVsCodeApi = () => ({getState: () => window.saved, setState: value => {window.saved = value;}, postMessage: message => window.sentMessages.push(structuredClone(message))});
        });
        await home.goto(new URL('/center?view=home&lang=ko', chat.url()).href);
        for (const data of snapshots.values()) await send(home, data.type === 'host.initialize' ? {...data, panelId: 'preset-settings-home'} : data);
      }
      await home.setViewportSize(chat.viewportSize());
      await home.bringToFront();
      await send(home, {type: 'settings.open', section: 'agents'});
      return home;
    },
    async back() {
      if (home) {
        await chat.setViewportSize(home.viewportSize());
        const theme = await home.evaluate(() => [...document.body.classList].find(name => ['vscode-dark', 'vscode-light', 'vscode-high-contrast'].includes(name)));
        if (theme) await chat.evaluate(theme => { document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast'); document.body.classList.add(theme); }, theme);
      }
      await chat.bringToFront();
      return chat;
    },
    async close() { if (home) await home.close(); }
  };
}
async function checkAgentPresets(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const fs=require('node:fs'),path=require('node:path');
  const artifactDir=artifactDirectory('agent-settings-sets', process.env.AF_PRESETS_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir,{recursive:true});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const surfaces = await presetSurfaces(page);
  const emit = data => surfaces.emit(page, data);
  const messages=type=>page.evaluate(type=>window.sentMessages.filter(m=>m.type===type),type);
  const chooseModel=async(container,value)=>{
    await container.locator('button[data-field="model"]').click();
    const option=container.locator('.model-picker-option[data-value="'+value+'"]');
    if(!await option.count()) for(const tab of await container.locator('.model-vendor-tab').all()) {
      if(!await tab.isDisabled())await tab.click();if(await option.count())break;
    }
    await option.click();
  };
  const settingsFor=model=>Object.fromEntries(['main','work','workLight','verification'].map(role=>[role,{model,reasoningEffort:'medium'}]));
  const projectSet=settingsFor('gpt-6-sol'), quality=settingsFor('gpt-6-astra'), globalSet=settingsFor('claude-opus-5-5');
  const capabilities={submit:{model:true,reasoning:true,fast:true},send:{model:true,reasoning:true,fast:true}};
  const initialize=async(panelId,model='gpt-6-sol',extra={})=>emit({type:'host.initialize',panelId,role:'main',projectName:'project',runtimeAvailable:true,running:false,statusItems:[],queueCount:0,agentSettingsVersion:1,agentSettingsScope:'chat',agentSettingsSet:'Chat',model,reasoning:'medium',agentModels:{work:projectSet.work,workLight:projectSet.workLight,verification:projectSet.verification},capabilities,...extra});
  await initialize('preset-check');
  await emit({type:'models.list',models:['gpt-6-astra','gpt-6-sol','claude-opus-5-5']});
  const settings={global:{},project:projectSet,projectAvailable:true,defaultSetId:'codex',presets:[
    {id:'codex',builtIn:true,scope:'global',name:'Codex',isDefault:true,inUse:true,settings:projectSet},
    {id:'quality',scope:'global',name:'Quality',settings:quality},
    {id:'claude',builtIn:true,scope:'global',name:'Claude',settings:globalSet}
  ]};
  await emit({type:'agent.defaults',settings});
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#model-menu #agent-default-scope').count(),0,'Chat has no scope selector');
  for(const id of ['create','rename','delete','default']) assert.equal(await page.locator('#model-menu #agent-preset-'+id).count(),0,'Set management is settings-only');
  assert.deepEqual(await page.locator('#agent-preset-select option').evaluateAll(options=>options.map(o=>o.value)),['','Codex','Quality','Claude']);
  const beforeFields=(await messages('agent.preset.field')).length;
  await chooseModel(page.locator('#model-menu [data-agent-role="main"]'),'gpt-6-astra');
  assert.equal((await messages('agent.preset.field')).length,beforeFields,'Chat edits never write to a stored set');
  assert.equal((await messages('composer.settings')).at(-1).model,'gpt-6-astra');
  await page.locator('#agent-preset-select').selectOption('Quality');
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'copy',scope:'global',name:'Quality'});
  await emit({type:'agent.preset.result',scope:'global',name:'Quality',settings:quality});
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6-astra');
  assert.equal(await page.locator('#model-menu [data-field="model"]').first().isDisabled(),true,'Named sets lock chat model controls');
  assert.equal(await page.locator('#model-menu [data-field="reasoningEffort"]').first().isDisabled(),true);
  assert.equal(await page.locator('#model-menu [data-field="fast"]').first().isDisabled(),true);
  await page.evaluate(()=>sessionStorage.setItem('submission-restoration-fixture',JSON.stringify(window.saved)));
  await page.reload();await initialize('preset-check','gpt-6-astra',{agentSettingsScope:'global',agentSettingsSet:'Quality',agentModels:{work:quality.work,workLight:quality.workLight,verification:quality.verification}});
  await emit({type:'models.list',models:['gpt-6-astra','gpt-6-sol','claude-opus-5-5']});await emit({type:'agent.defaults',settings});
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#agent-preset-select').inputValue(),'Quality');
  assert.equal(await page.locator('#model-menu [data-field="model"]').first().isDisabled(),true,'Restoration retains named-set lock');
  await page.locator('#agent-preset-select').selectOption('');
  assert.equal(await page.locator('#model-menu [data-field="model"]').first().isDisabled(),false,'Chat mode unlocks independent editing');
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6-astra','Detaching preserves copied values');
  await emit({type:'agent.defaults' ,settings:{...settings,project:globalSet}});
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6-astra','Later project edits do not change an existing chat');
  await emit({type:'agent.defaults',settings});
  await page.keyboard.press('Escape');
  page = await surfaces.open();
  await page.locator('#settings-tab-agents').click();
  assert.equal(await page.locator('#global-agent-settings #agent-default-scope').count(),0,'Settings has no scope selector');
  assert.equal(await page.locator('#agent-preset-select').inputValue(),'Codex');
  const beforeDefaults=(await messages('agent.defaults.save')).length;
  const beforeActions=(await messages('agent.preset')).length;
  await page.locator('#agent-preset-select').selectOption('Quality');
  assert.equal((await messages('agent.preset')).length,beforeActions,'Opening a set in settings does not apply it to project or chat');
  await chooseModel(page.locator('#agent-default-fields [data-agent-role="work"]'),'claude-opus-5-5');
  assert.deepEqual((await messages('agent.preset.field')).at(-1),{type:'agent.preset.field',scope:'global',name:'Quality',role:'work',field:'model',value:'claude-opus-5-5'});
  assert.equal((await messages('agent.defaults.save')).length,beforeDefaults,'Editing a custom set leaves project defaults alone');
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.agentModels.work.model),'gpt-6-astra','Editing a source set leaves the copied chat alone');
  await page.locator('#agent-preset-default').click();
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'default',scope:'global',name:'Quality'});
  settings.defaultSetId='quality';
  settings.presets.forEach(set=>{set.isDefault=set.id==='quality';set.inUse=set.isDefault;});
  await emit({type:'agent.defaults',settings});await emit({type:'agent.preset.result',scope:'global',name:'Quality'});
  assert.equal(await page.locator('#agent-preset-default').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#agent-preset-default').isDisabled(),true);
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6-astra','Default designation leaves this chat unchanged');
  assert.equal(await page.locator('#agent-preset-rename summary').getAttribute('aria-disabled'),'false','Default sets may be renamed');
  assert.equal(await page.locator('#agent-preset-delete').isDisabled(),false,'A custom project default may be deleted');
  await page.locator('#agent-preset-delete').click();
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'delete',scope:'global',name:'Quality'});
  assert.equal(await page.locator('#agent-preset-delete').isDisabled(),true,'Deletion stays disabled while saving');
  await emit({type:'agent.preset.result',error:'Delete failed'});
  assert.equal(await page.locator('#agent-preset-delete').isDisabled(),false,'Failed deletion can be retried');
  await page.locator('#agent-preset-delete').click();
  settings.defaultSetId=undefined;settings.project={};settings.presets=settings.presets.filter(set=>set.id!=='quality');
  settings.presets.forEach(set=>{set.isDefault=false;set.inUse=false;});
  await emit({type:'agent.defaults',settings});await emit({type:'agent.preset.result',scope:'global',name:'Quality'});
  assert.equal(await page.locator('#agent-preset-select option[value="Quality"]').count(),0);
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6-astra','Deleting a source leaves the copied chat model intact');
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.agentModels.work.model),'gpt-6-astra','Deleting a source leaves copied role settings intact');
  settings.defaultSetId='codex';settings.presets.forEach(set=>{set.isDefault=set.id==='codex';set.inUse=set.isDefault;});
  await emit({type:'agent.defaults',settings});
  await page.locator('#agent-preset-select').selectOption('Codex');
  assert.equal(await page.locator('#agent-default-fields [data-field="model"]').first().isDisabled(),true,'Built-in sets are read-only');
  assert.equal(await page.locator('#agent-preset-rename summary').getAttribute('aria-disabled'),'true');
  assert.equal(await page.locator('#agent-preset-delete').isDisabled(),true);
  await page.locator('#agent-preset-select').selectOption('Claude');
  assert.equal(await page.locator('#agent-preset-delete').isDisabled(),true,'Even an unused built-in cannot be deleted');
  await page.locator('#agent-preset-create summary').click();
  await page.locator('#agent-preset-name').fill('New set');await page.locator('#agent-preset-save').click();
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'save',scope:'global',name:'New set',sourceName:'Claude'});
  await emit({type:'agent.preset.result',error:'Save failed'});
  assert.equal(await page.locator('#agent-preset-name').inputValue(),'New set');
  assert.equal(await page.locator('#agent-preset-status').textContent(),'Save failed');
  await page.locator('#agent-preset-save').click();
  settings.presets.push({scope:'global',name:'New set',settings:projectSet});
  await emit({type:'agent.defaults',settings});await emit({type:'agent.preset.result',scope:'global',name:'New set'});
  assert.equal(await page.locator('#agent-preset-create').getAttribute('open'),null);
  await page.locator('#agent-preset-rename summary').click();
  await page.locator('#agent-preset-rename-name').fill('Renamed');await page.locator('#agent-preset-rename-save').click();
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'rename',scope:'global',name:'New set',newName:'Renamed'});
  settings.presets.find(p=>p.name==='New set').name='Renamed';
  settings.presets.find(p=>p.name==='Renamed').inUse=true;
  await emit({type:'agent.defaults',settings});await emit({type:'agent.preset.result',scope:'global',name:'Renamed'});
  assert.equal(await page.locator('#agent-preset-delete').isDisabled(),false,'A custom set used by another project may be deleted');
  await page.locator('#agent-preset-delete').click();
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'delete',scope:'global',name:'Renamed'});
  settings.presets=settings.presets.filter(p=>p.name!=='Renamed');
  await emit({type:'agent.defaults',settings});await emit({type:'agent.preset.result',scope:'global',name:'Renamed'});
  await page.locator('#settings-tab-agents').click();
  for(const theme of ['vscode-dark','vscode-light','vscode-high-contrast']) {
    await page.evaluate(value=>{document.body.classList.remove('vscode-dark','vscode-light','vscode-high-contrast');document.body.classList.add(value);},theme);
    for(const size of [{width:795,height:900},{width:465,height:556},{width:320,height:556},{width:721,height:402}]) {
      await page.setViewportSize(size);
      assert.equal(await page.locator('#global-agent-settings').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'Settings fit '+size.width);
      await page.screenshot({path:path.join(artifactDir,`settings-${theme}-${size.width}.png`)});
      page = await surfaces.back();await page.locator('#model-button').click();
      assert.equal(await page.locator('#model-menu').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'Chat fits '+size.width);
      const picker=page.locator('#model-menu [data-agent-role="main"] .model-picker-button');
      await picker.focus();await page.keyboard.press('Enter');await page.keyboard.press('Escape');
      assert.equal(await picker.evaluate(el=>el===document.activeElement),true);
      await page.screenshot({path:path.join(artifactDir,`chat-${theme}-${size.width}.png`)});
      await page.keyboard.press('Escape');page = await surfaces.open();await page.locator('#settings-tab-agents').click();
    }
  }
  page = await surfaces.back();await page.setViewportSize({width:795,height:900});
  await initialize('fresh-chat');await emit({type:'agent.defaults',settings});
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6-sol','New host snapshots always start from project defaults');
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#agent-preset-select').inputValue(),'');
  await chooseModel(page.locator('#model-menu [data-agent-role="main"]'),'claude-opus-5-5');
  await page.evaluate(()=>sessionStorage.setItem('submission-restoration-fixture',JSON.stringify(window.saved)));
  await page.reload();await initialize('fresh-chat','claude-opus-5-5');await emit({type:'agent.defaults',settings});
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'claude-opus-5-5','Restoring a chat keeps its own values');
  await page.locator('#prompt').fill('Check copied settings');await page.locator('#prompt').press('Enter');
  assert.equal((await messages('chat.send')).at(-1).execution.model,'claude-opus-5-5');
  await emit({type:'session.bound',agentId:'bound-chat'});
  await emit({type:'capabilities.updated',capabilities:{...capabilities,send:{model:true,reasoning:true,sessionProvider:'claude'}}});
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#agent-preset-select option[value="Codex"]').evaluate(option=>option.disabled),true,'Existing provider-bound session protection remains');
  assert.equal(await page.locator('#agent-preset-select option[value=""]').evaluate(option=>option.disabled),false,'Chat mode remains accessible');
  // A bound chat still takes a set on its own provider (Human report 2026-10-17).
  assert.equal(await page.locator('#agent-preset-select option[value="Claude"]').evaluate(option=>option.disabled),false,'A set on the bound provider remains selectable');
  await page.locator('#agent-preset-select').selectOption('Claude');
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'copy',scope:'global',name:'Claude'});
  await emit({type:'agent.preset.result',scope:'global',name:'Claude',settings:globalSet});
  assert.equal(await page.locator('#agent-preset-select').inputValue(),'Claude');
  await page.keyboard.press('Escape');
  await initialize('unconfigured',undefined,{model:undefined,reasoning:undefined,agentModels:{}});
  await emit({type:'agent.defaults',settings:{global:{},project:{},projectAvailable:true,presets:[{scope:'global',name:'Default',isDefault:true,settings:{}}]}});
  await page.locator('#model-button').click();
  assert.ok(!await surfaces.chat.evaluate(()=>window.saved.model),'Opening settings does not invent a model for an unconfigured project');
  await page.keyboard.press('Escape');
  const {importTypeScript}=await import('../support/import-typescript.mjs');
  const {factoryAgentPresets}=await importTypeScript('src/infrastructure/agent-factory/providers/provider-defaults.ts');
  const supplied=factoryAgentPresets();
  await initialize('supplied-preview',supplied[0].settings.main.model,{reasoning:supplied[0].settings.main.reasoningEffort,agentModels:{work:supplied[0].settings.work,workLight:supplied[0].settings.workLight,verification:supplied[0].settings.verification}});
  await emit({type:'models.list',models:[...new Set(supplied.flatMap(set=>Object.values(set.settings).map(value=>value.model).filter(Boolean)))]});
  await emit({type:'agent.defaults',settings:{global:{},project:supplied[3].settings,projectAvailable:true,defaultSetId:supplied[3].id,presets:supplied.map((set,index)=>({...set,scope:'global',builtIn:true,isDefault:index===3,inUse:index===3}))}});
  page = await surfaces.open();await page.locator('#settings-tab-agents').click();
  assert.deepEqual(await page.locator('#agent-preset-select option').evaluateAll(options=>options.map(o=>o.value)),['','Codex','Claude','Antigravity','Maestro']);
  assert.match(await page.locator('#agent-preset-select option[value="Maestro"]').textContent(), /Maestro.*(Default|기본)/);
  await page.locator('#agent-preset-select').selectOption('Maestro');
  await page.setViewportSize({width:465,height:556});
  await page.screenshot({path:path.join(artifactDir,'maestro-settings.png')});
  assert.equal(await page.locator('#agent-default-fields [data-agent-role="work"] [data-field="model"]').textContent(),'claude-opus-5-5');
  assert.equal(await page.locator('#agent-default-fields [data-agent-role="workLight"] [data-field="model"]').textContent(),'claude-sonnet-5-5');
  page = await surfaces.back();await page.locator('#model-button').click();
  await page.locator('#agent-preset-select').selectOption('Maestro');
  await emit({type:'agent.preset.result',scope:'global',name:'Maestro',settings:supplied[3].settings});
  await page.screenshot({path:path.join(artifactDir,'maestro-chat.png')});
  assert.equal(await page.locator('#model-menu [data-agent-role="main"] [data-field="reasoningEffort"]').getAttribute('aria-valuetext'),'보통');
  assert.equal(await page.locator('#model-menu [data-field="model"]').first().isDisabled(),true);
  await page.keyboard.press('Escape');
  // Maestro stays selectable in a Codex-bound chat; the host adapts its Conductor model to Codex.
  await initialize('bound-maestro','gpt-6-astra');
  await emit({type:'agent.defaults',settings:{global:{},project:supplied[0].settings,projectAvailable:true,defaultSetId:supplied[0].id,presets:supplied.map((set,index)=>({...set,scope:'global',builtIn:true,isDefault:index===0,inUse:index===0}))}});
  await emit({type:'session.bound',agentId:'bound-maestro'});
  await emit({type:'capabilities.updated',capabilities:{...capabilities,send:{model:true,reasoning:true,sessionProvider:'codex'}}});
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#agent-preset-select option[value="Maestro"]').evaluate(option=>option.disabled),false,'Maestro adapts to the bound provider');
  assert.equal(await page.locator('#agent-preset-select option[value="Codex"]').evaluate(option=>option.disabled),false);
  assert.equal(await page.locator('#agent-preset-select option[value="Claude"]').evaluate(option=>option.disabled),true,'A set on another provider stays unavailable');
  await page.locator('#agent-preset-select').selectOption('Maestro');
  assert.deepEqual((await messages('agent.preset')).at(-1),{type:'agent.preset',action:'copy',scope:'global',name:'Maestro'});
  await emit({type:'agent.preset.result',scope:'global',name:'Maestro',settings:{...supplied[3].settings,main:{model:'gpt-6.1-sol',reasoningEffort:'high',fast:false}}});
  assert.equal(await page.locator('#agent-preset-select').inputValue(),'Maestro');
  assert.equal(await surfaces.chat.evaluate(()=>window.saved.model),'gpt-6.1-sol','The adapted Conductor model is applied');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>sessionStorage.removeItem('submission-restoration-fixture'));
  assert.deepEqual(surfaces.errors, [], 'Settings home has no page errors');
  await surfaces.close();
  assert.deepEqual(errors,[],'No page errors');
  console.log('Settings-only set management, independent chat copies, empty defaults, restoration, request capture and responsive/theme/keyboard checks passed');
}
module.exports={checkAgentPresets};

// Compare the real global editor and chat popover with identical values and content width.
async function checkAgentSettingsConsistency(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('agent-settings-consistency', process.env.AF_PRESETS_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, {recursive: true});
  const surfaces = await presetSurfaces(page);
  const emit = data => surfaces.emit(page, data);
  const settings = {main:{model:'gpt-6-astra',reasoningEffort:'medium'}, work:{model:'claude-opus-5-5',reasoningEffort:'low'}, workLight:{model:'claude-opus-5-5',reasoningEffort:'none'}, verification:{model:'gpt-6-sol',reasoningEffort:'high'}, fastByRoleModel:{main:{'gpt-6-astra':true}, verification:{'gpt-6-sol':false}}};
  await emit({type:'host.initialize',panelId:'settings-consistency',role:'main',model:settings.main.model,reasoning:settings.main.reasoningEffort,agentModels:{work:settings.work,workLight:settings.workLight,verification:settings.verification},agentFastModes:settings.fastByRoleModel,fastMode:true,runtimeAvailable:true,running:false,statusItems:[],queueCount:0,capabilities:{submit:{model:true,reasoning:true,fast:true},send:{model:true,reasoning:true,fast:true}}});
  await emit({type:'models.list',models:['gpt-6-astra','gpt-6-sol','claude-opus-5-5']});
  await emit({type:'agent.defaults',settings:{global:settings,project:settings,projectAvailable:true,presets:['global','project','chat'].map(scope=>({scope,name:'Default',isDefault:true,settings}))}});
  // Both real templates use the Korean host locale.
  const read = async selector => page.locator(selector).evaluate(editor => {
    const origin = editor.getBoundingClientRect(), es = getComputedStyle(editor);
    const inset = parseFloat(es.paddingLeft) + parseFloat(es.borderLeftWidth);
    const style = el => {
      const s = getComputedStyle(el), b = el.getBoundingClientRect();
      return {x:Math.round((b.x-origin.x-inset)*100)/100,y:Math.round(b.y*100)/100,width:Math.round(b.width*100)/100,height:Math.round(b.height*100)/100,border:s.border,borderRadius:s.borderRadius,background:s.backgroundColor,color:s.color,padding:s.padding,fontSize:s.fontSize,display:s.display};
    };
    return {width:origin.width-parseFloat(es.borderLeftWidth)-parseFloat(es.borderRightWidth)-parseFloat(es.paddingLeft)-parseFloat(es.paddingRight),overflow:editor.scrollWidth>editor.clientWidth+1,rows:[...editor.querySelectorAll('.agent-model-row')].map(row=>({role:row.dataset.agentRole,tracks:getComputedStyle(row).gridTemplateRows,layout:[...row.children].map(el=>({class:el.className,height:el.getBoundingClientRect().height,area:getComputedStyle(el).gridArea,margin:getComputedStyle(el).margin,rows:getComputedStyle(el).gridTemplateRows,display:getComputedStyle(el).display,lineHeight:getComputedStyle(el).lineHeight})),aria:row.getAttribute('aria-label'),box:style(row),model:style(row.querySelector('.model-picker-button')),reasoning:style(row.querySelector('input[type="range"]')),value:row.querySelector('input[type="range"]').getAttribute('aria-valuetext'),pressed:row.querySelector('.agent-fast-toggle')?.getAttribute('aria-pressed') ?? null,icon:row.querySelector('.toggle-icon')?style(row.querySelector('.toggle-icon')):null,fast:row.querySelector('.agent-fast-toggle')?style(row.querySelector('.agent-fast-toggle')):null}))};
  });
  await emit({type:'agent.preset.result',scope:'chat',name:'Default',settings});
  const evidence = [];
  for (const size of [{width:795,height:900},{width:566,height:650},{width:465,height:556},{width:320,height:556},{width:721,height:402}]) {
    await page.setViewportSize(size);
    await page.locator('#model-button').click();
    await page.locator('#model-menu').evaluate(el=>{el.style.width='';el.style.maxWidth='';el.style.right='';});
    await page.keyboard.press('Escape');
    page = await surfaces.open();
    await page.locator('#settings-tab-agents').click();
    await page.locator('#global-agent-settings').evaluate(el=>{el.style.width='';});
    await settleSettings(page);
    await page.mouse.move(0,0);
    await settleSettings(page);
    const global = await read('#global-agent-settings');
    // Global settings now page role rows; measure each on its actual visible page.
    const roles = global.rows.slice(0, 4).map(row => row.role);
    global.rows = [];
    for (const role of roles) {
      await revealSetting(page, page.locator('#global-agent-settings [data-agent-role="' + role + '"] .model-picker-button'));
      assert.equal(await horizontalOverflow(page), 'false', 'Every role fits its settings page');
      global.rows.push((await read('#global-agent-settings')).rows.find(row => row.role === role));
    }
    await page.locator('#status-settings').screenshot({path:path.join(artifactDir,`global-${size.width}x${size.height}.png`)});
    page = await surfaces.back();
    await page.locator('#model-button').click();
    // Compare controls in each surface's real responsive layout.
    await page.mouse.move(0,0);
    const chat = await read('#model-menu');
    const menuBounds = await page.locator('#model-menu').boundingBox();
    assert.ok(menuBounds.x >= 0 && menuBounds.y >= 0 && menuBounds.x + menuBounds.width <= size.width + 1 && menuBounds.y + menuBounds.height <= size.height + 1, 'Chat menu stays inside the viewport');
    await page.locator('#model-menu').screenshot({path:path.join(artifactDir,`chat-${size.width}x${size.height}.png`)});
    evidence.push({size,global,chat});
    fs.writeFileSync(path.join(artifactDir,'control-geometry.json'),JSON.stringify(evidence,null,2));
    assert.equal(global.overflow,false,'Global settings must not overflow horizontally');
    assert.equal(chat.overflow,false,'Chat settings must not overflow horizontally');
    for (let i=0;i<4;i++) {
      const g=global.rows[i], c=chat.rows[i];
      assert.equal(g.role,c.role);
      assert.equal(g.aria,c.aria,'Both scopes expose role groups');
      assert.equal(g.value,c.value,'Reasoning labels preserve the saved values');
      assert.equal(g.pressed,c.pressed,'Fast states match');
      // The paged global editor includes fallback rows; the chat menu is intentionally compact.
      // Compare shared control semantics/theme while checking each layout's usable bounds.
      for (const key of ['model', 'reasoning', 'fast', 'icon']) {
        if (!g[key] || !c[key]) { assert.equal(g[key], c[key]); continue; }
        for (const control of [g[key], c[key]]) {
          assert.ok(control.width > 0 && control.height > 0, `${key} remains rendered at ${size.width}`);
        }
        for (const property of ['color', 'fontSize']) assert.equal(g[key][property], c[key][property], `${key} ${property} stays consistent`);
      }
    }
    // Open picker keyboard navigation retains the real accessible control.
    const picker=page.locator('#model-menu .agent-model-row[data-agent-role="main"] .model-picker-button');
    await picker.focus(); await page.keyboard.press('Enter');
    assert.equal(await picker.getAttribute('aria-expanded'),'true');
    await page.screenshot({path:path.join(artifactDir,`picker-${size.width}x${size.height}.png`)});
    await page.keyboard.press('Escape');
    assert.equal(await picker.getAttribute('aria-expanded'),'false');
    assert.equal(await picker.evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(surfaces.errors, [], 'Settings home has no page errors');
  await surfaces.close();
  console.log('Paged global/chat controls, Korean labels, role accessibility and picker keyboard own checks passed');
}
module.exports.checkAgentSettingsConsistency = checkAgentSettingsConsistency;
