import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

const {codexWindows,codexHistory,claudeWindows,createAccountUsageReader,readAccountIdentity} = await importTypeScript('src/infrastructure/agent-factory/providers/provider-account-usage.ts');
const {parseClientMessage} = await importTypeScript('src/protocol/validator.ts');

test('quota windows follow actual durations and preserve independent model buckets', () => {
  const windows=codexWindows({rateLimits:{primary:{usedPercent:99,windowDurationMins:300}},rateLimitsByLimitId:{
    codex:{limitId:'codex',primary:{usedPercent:2,windowDurationMins:10080,resetsAt:1792896621}},
    model:{limitId:'model',limitName:'Model pool',primary:{usedPercent:0,windowDurationMins:15},secondary:{usedPercent:50,windowDurationMins:300}}
  }});
  assert.deepEqual(windows.map(value=>[value.id,value.durationMinutes,value.usedPercent]),[['codex/10080',10080,2],['model/15',15,0],['model/300',300,50]]);
  assert.equal(windows[0].resetsAt,1792896621);
  assert.deepEqual(codexWindows({rateLimits:{primary:{usedPercent:101,windowDurationMins:300},secondary:{usedPercent:0,windowDurationMins:0}}}),[]);
});

test('Claude OAuth percentages are already 0–100, and optional model windows remain distinct', () => {
  const windows=claudeWindows({five_hour:{utilization:53,resets_at:'2026-10-18T09:30:00Z'},seven_day:{utilization:52},seven_day_sonnet:{utilization:0},seven_day_opus:{utilization:null},extra_usage:{utilization:90}});
  assert.deepEqual(windows.map(value=>[value.id,value.usedPercent,value.durationMinutes]),[['five_hour',53,300],['seven_day',52,10080],['seven_day_sonnet',0,10080]]);
  assert.equal(windows[0].resetsAt,Date.parse('2026-10-18T09:30:00Z')/1000);
  assert.deepEqual(claudeWindows({five_hour:{utilization:-1},seven_day:{utilization:Infinity}}),[]);
});

test('daily account activity is not fabricated or doubled, and unsafe or invalid records remain unknown', () => {
  const history=codexHistory({summary:{lifetimeTokens:0,email:'private@example.test'},dailyUsageBuckets:[
    {startDate:'2026-10-18',tokens:30},{startDate:'2026-10-16',tokens:0},{startDate:'2026-10-18',tokens:30},
    {startDate:'2026-02-31',tokens:8},{startDate:'2026-10-17',tokens:null},{startDate:'2026-10-15',tokens:Number.MAX_SAFE_INTEGER+1}
  ]});
  assert.deepEqual(history,{lifetimeTokens:0,daily:[{date:'2026-10-16',tokens:0},{date:'2026-10-18',tokens:30}]});
  assert.equal(codexHistory({summary:{lifetimeTokens:null},dailyUsageBuckets:null}),undefined);
  assert.equal(JSON.stringify(history).includes('private'),false);
});

test('one cached account read serves multiple tabs, manual refresh bypasses TTL and failures stay provider-local', async () => {
  let now=0,calls=0,finish;
  const loaders={codex:async()=>{calls++;await new Promise(resolve=>{finish=resolve;});return {provider:'codex',status:'ok',windows:[],checkedAt:'x'};},
    claude:async()=>{throw new Error('secret credential or response body must not leak');},
    antigravity:async()=>{throw Object.assign(new Error('missing command'),{code:'ENOENT'});}};
  const read=createAccountUsageReader(loaders,()=>now,async()=>({scope:'local',daily:[]})),first=read(),parallel=read(true);
  assert.equal(first,parallel); finish(); const value=await first;
  assert.equal(value[0].status,'ok');assert.equal(value[1].issue,'fetch-failed');assert.equal(value[2].issue,'missing-cli');
  assert.equal(JSON.stringify(value).includes('secret'),false);
  assert.equal(await read(),value); assert.equal(calls,1);
  const forced=read(true);finish();await forced;assert.equal(calls,2);
  now=60000;const expired=read();finish();await expired;assert.equal(calls,3);
});

test('quota failures preserve independently available history, and history failure preserves quota windows', async () => {
  const windows=[{id:'five_hour',label:'Claude',durationMinutes:300,usedPercent:12}];
  const read=createAccountUsageReader({codex:async()=>({provider:'codex',windows:[]}),claude:async()=>({provider:'claude',windows}),antigravity:async()=>{throw new Error('quota down');}},Date.now,
    async provider=>{if(provider==='claude')throw new Error('private path');return {scope:'local',daily:[{date:'2026-10-18',tokens:123}]};});
  const result=await read();
  assert.equal(result[1].windows,windows);
  assert.equal(result[1].history.issue,'fetch-failed');
  assert.equal(result[2].status,'error');
  assert.deepEqual(result[2].history.daily,[{date:'2026-10-18',tokens:123}]);
  assert.equal(JSON.stringify(result).includes('private'),false);
});

test('durable quota snapshots precede pending refreshes, exclude raw data and never cross account identities', async () => {
  const values = new Map(), store = { get: key => values.get(key), async update(key, value) { values.set(key, structuredClone(value)); } };
  const logs = [], log = { debug() {}, info() {}, warn(event) { logs.push(event); } };
  let identity = 'a'.repeat(16), calls = 0, finish;
  const observation = usedPercent => ({ provider: 'codex', source: 'codex-app-server', status: 'ok', checkedAt: '2026-10-28T18:20:00Z',
    windows: [{ id: 'codex/10080', label: 'codex', durationMinutes: 10080, usedPercent, resetsAt: 1793800000 }], plan: 'pro',
    accessToken: 'private-token', email: 'private@example.test', history: { daily: [{ date: '2026-10-28', tokens: 15 }] } });
  const make = loader => createAccountUsageReader({ codex: loader }, Date.now, async () => ({ scope: 'local', daily: [] }), async () => identity, log);
  const seed = make(async () => observation(13)); seed.setSnapshotStore(store); await seed(true); await new Promise(resolve => setImmediate(resolve));
  assert.equal(values.size, 1);
  const serialized = JSON.stringify([...values.values()]);
  for (const forbidden of ['private-token', 'private@example.test', 'history']) assert.equal(serialized.includes(forbidden), false);
  const key = [...values.keys()][0], pristine = structuredClone(values.get(key));
  const restored = make(async () => { calls++; return new Promise(resolve => { finish = resolve; }); }); restored.setSnapshotStore(store);
  assert.equal((await restored.snapshot())[0].windows[0].usedPercent, 13);
  assert.equal(calls, 0, 'Restoring a snapshot does not run a provider command or request');
  const pending = restored(true);
  assert.equal((await restored.snapshot())[0].windows[0].usedPercent, 13, 'A blocked network refresh never blocks the saved quota');
  finish(observation(17)); assert.equal((await pending)[0].windows[0].usedPercent, 17);
  assert.equal(JSON.stringify(await restored.snapshot()).includes('private'), false, 'In-memory snapshots also exclude raw account fields');
  await new Promise(resolve => setImmediate(resolve));
  const failed = make(async () => { throw new Error('network down'); }); failed.setSnapshotStore(store);
  assert.equal((await failed.snapshot())[0].windows[0].usedPercent, 17);
  assert.equal((await failed(true))[0].windows[0].usedPercent, 17, 'A failed first refresh after restart preserves the saved last success');
  identity = 'b'.repeat(16);
  assert.deepEqual(await restored.snapshot(), [], 'Switching accounts invalidates both saved quotas and the TTL cache');
  const switched = restored(); assert.equal(calls, 2); finish(observation(29)); await switched;
  identity = undefined;
  assert.deepEqual(await restored.snapshot(), []);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(values.get(key).entries, [], 'Unknown identity is not considered the same signed-in account');
  identity = 'a'.repeat(16); pristine.entries[0].usage.windows[0].usedPercent = 101; values.set(key, pristine);
  const corrupt = make(async () => observation(31)); corrupt.setSnapshotStore(store); assert.deepEqual(await corrupt.snapshot(), []);
  const unavailableStore = { get() { throw new Error('private storage error'); }, async update() { throw new Error('private write error'); } };
  corrupt.setSnapshotStore(unavailableStore); assert.equal((await corrupt(true))[0].windows[0].usedPercent, 31);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(logs.includes('account.usage.snapshot-load-failed')); assert.ok(logs.includes('account.usage.snapshot-save-failed'));
});

test('a failed read keeps the same account\'s last success, consecutive failures keep its time and recovery replaces it', async () => {
  const {createDiagnostics}=await importTypeScript('src/common/diagnostics.ts');
  const events=[],log=createDiagnostics(event=>events.push(event),'test');
  const outcome={codex:[],claude:[],antigravity:[]},identity={codex:'codex-a',claude:'claude-a',antigravity:undefined};
  const window=(id,usedPercent)=>({id,label:'Claude',durationMinutes:300,usedPercent});
  const loader=provider=>async()=>{const next=outcome[provider].shift();if(next instanceof Error)throw next;return next;};
  const read=createAccountUsageReader({codex:loader('codex'),claude:loader('claude'),antigravity:loader('antigravity')},Date.now,
    async()=>({scope:'local',daily:[]}),async provider=>identity[provider],log);
  const ok=(provider,checkedAt,windows,plan)=>({provider,status:'ok',checkedAt,windows,...(plan?{plan}:{})});
  const fetchFailed=()=>Object.assign(new Error('secret response body'),{code:'ECONNRESET'});
  outcome.codex.push(ok('codex','2026-10-19T16:40:00.000Z',[window('codex/10080',27)],'pro'));
  outcome.claude.push(ok('claude','2026-10-19T16:41:00.000Z',[window('five_hour',61)],'max'));
  outcome.antigravity.push(ok('antigravity','2026-10-19T16:42:00.000Z',[window('gemini-5h',0)]));
  const [codex1,claude1]=await read(true);
  assert.equal(claude1.succeededAt,'2026-10-19T16:41:00.000Z');assert.equal(codex1.succeededAt,'2026-10-19T16:40:00.000Z');

  outcome.codex.push(ok('codex','2026-10-19T16:46:00.000Z',[window('codex/10080',28)],'pro'));
  outcome.claude.push(fetchFailed());
  outcome.antigravity.push(new Error('agy timed out'));
  const [codex2,claude2,agy2]=await read(true);
  assert.equal(claude2.status,'error');assert.equal(claude2.issue,'fetch-failed');
  assert.deepEqual(claude2.windows.map(value=>value.usedPercent),[61],'Failure keeps the last successful numbers, not 0%');
  assert.equal(claude2.plan,'max');assert.equal(claude2.succeededAt,'2026-10-19T16:41:00.000Z');
  assert.notEqual(claude2.checkedAt,claude2.succeededAt,'The failed attempt keeps its own check time');
  assert.equal(codex2.status,'ok');assert.equal(codex2.windows[0].usedPercent,28,'Other providers stay independent');
  assert.deepEqual(agy2.windows,[],'A provider whose account cannot be confirmed does not reuse its last success');assert.equal(agy2.succeededAt,undefined);
  assert.equal(claude2.windows.some(value=>value.id.startsWith('codex')||value.id.startsWith('gemini')),false,'No provider borrows another provider\'s values');

  outcome.claude.push(fetchFailed());
  const claude3=(await read(true))[1];
  assert.equal(claude3.succeededAt,'2026-10-19T16:41:00.000Z','Consecutive failures keep the actual last success time');
  assert.equal(claude3.windows[0].usedPercent,61);

  outcome.claude.push(ok('claude','2026-10-19T16:48:00.000Z',[window('five_hour',63)],'max'));
  const claude4=(await read(true))[1];
  assert.equal(claude4.status,'ok');assert.equal(claude4.issue,undefined);
  assert.equal(claude4.windows[0].usedPercent,63);assert.equal(claude4.succeededAt,'2026-10-19T16:48:00.000Z');

  const failed=events.filter(event=>event.event==='account.usage.failed'&&event.data.provider==='claude');
  assert.deepEqual(failed.map(event=>[event.level,event.data.failedAttempts,event.data.keptLastSuccess,event.data.lastSucceededAt,event.data.errorCode,event.data.stage]),
    [['warn',1,true,'2026-10-19T16:41:00.000Z','ECONNRESET','loader'],['warn',2,true,'2026-10-19T16:41:00.000Z','ECONNRESET','loader']]);
  assert.equal(failed[1].data.failedSince,failed[0].data.failedSince);
  const recovered=events.filter(event=>event.event==='account.usage.recovered');
  assert.deepEqual(recovered.map(event=>[event.level,event.data.provider,event.data.failedAttempts,event.data.failedSince]),[['info','claude',2,failed[0].data.failedSince]]);
  assert.ok(events.every(event=>typeof event.data.durationMs==='number'));
  const logged=JSON.stringify(events);
  for(const leaked of ['secret','claude-a','codex-a'])assert.equal(logged.includes(leaked),false,'Logs carry neither content nor account identity: '+leaked);
});

test('a changed or unconfirmable account never inherits another account\'s values, and a first failure has none', async () => {
  const outcome=[],identity={current:'one'};
  const read=createAccountUsageReader({claude:async()=>{const next=outcome.shift();if(next instanceof Error)throw next;return next;}},Date.now,
    async()=>({scope:'local',daily:[]}),async()=>identity.current);
  outcome.push(new Error('down'));
  const first=(await read(true))[0];
  assert.deepEqual(first.windows,[]);assert.equal(first.succeededAt,undefined);assert.equal(first.status,'error');
  outcome.push({provider:'claude',status:'ok',checkedAt:'2026-10-19T16:41:00.000Z',windows:[{id:'five_hour',label:'Claude',durationMinutes:300,usedPercent:61}]});
  assert.equal((await read(true))[0].windows.length,1);
  identity.current='two';outcome.push(new Error('down'));
  const switched=(await read(true))[0];
  assert.deepEqual(switched.windows,[],'A different signed-in account does not show the previous account\'s values');
  assert.equal(switched.succeededAt,undefined);
  identity.current='one';outcome.push(new Error('down'));
  assert.deepEqual((await read(true))[0].windows,[],'Values dropped at an account change are not restored later');
  outcome.push({provider:'claude',status:'ok',checkedAt:'2026-10-19T16:50:00.000Z',windows:[{id:'five_hour',label:'Claude',durationMinutes:300,usedPercent:5}]});
  await read(true);identity.current=undefined;outcome.push(new Error('down'));
  assert.deepEqual((await read(true))[0].windows,[],'An account that can no longer be confirmed does not inherit values');
  outcome.push({provider:'claude',status:'ok',checkedAt:'2026-10-19T16:55:00.000Z',windows:[{id:'five_hour',label:'Claude',durationMinutes:300,usedPercent:7}]});
  await read(true);outcome.push(new Error('down'));
  assert.deepEqual((await read(true))[0].windows,[],'A success whose account was never confirmed is not reused either');
});

test('account identity is a local fingerprint of account IDs only, never of tokens', async () => {
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
  const home=await mkdtemp(join(tmpdir(),'af-identity-')),saved={HOME:process.env.HOME,CLAUDE_CONFIG_DIR:process.env.CLAUDE_CONFIG_DIR,CODEX_HOME:process.env.CODEX_HOME};
  try {
    process.env.HOME=home;delete process.env.CLAUDE_CONFIG_DIR;delete process.env.CODEX_HOME;
    assert.equal(await readAccountIdentity('claude'),undefined,'No record means the account is unknown');
    await mkdir(join(home,'.codex'));await mkdir(join(home,'.gemini'));
    await writeFile(join(home,'.claude.json'),JSON.stringify({oauthAccount:{accountUuid:'acct-1',organizationUuid:'org-1',emailAddress:'private@example.test'}}));
    await writeFile(join(home,'.codex','auth.json'),JSON.stringify({tokens:{account_id:'codex-1',access_token:'token-1'}}));
    await writeFile(join(home,'.gemini','google_accounts.json'),JSON.stringify({active:'person@example.test',old:[]}));
    const claude=await readAccountIdentity('claude'),codex=await readAccountIdentity('codex'),agy=await readAccountIdentity('antigravity');
    assert.match(claude,/^[0-9a-f]{16}$/);assert.match(codex,/^[0-9a-f]{16}$/);assert.match(agy,/^[0-9a-f]{16}$/);
    await writeFile(join(home,'.codex','auth.json'),JSON.stringify({tokens:{account_id:'codex-1',access_token:'token-2'}}));
    assert.equal(await readAccountIdentity('codex'),codex,'A refreshed token is the same account');
    await writeFile(join(home,'.claude.json'),JSON.stringify({oauthAccount:{accountUuid:'acct-2',organizationUuid:'org-1'}}));
    assert.notEqual(await readAccountIdentity('claude'),claude,'Another account changes the fingerprint');
  } finally {
    for(const [key,value] of Object.entries(saved)) if(value===undefined)delete process.env[key];else process.env[key]=value;
    await rm(home,{recursive:true,force:true});
  }
});

test('account requests reject invalid refresh controls and never accept credential or path input', () => {
  const message={type:'usage.account.request',requestId:3,force:true};
  assert.deepEqual(parseClientMessage({...message,token:'secret',provider:'evil',credentialPath:'/tmp/x'}),message);
  for(const extra of [{requestId:-1},{requestId:1.5},{force:'true'},{force:1}])assert.equal(parseClientMessage({...message,...extra}),undefined);
  assert.deepEqual(parseClientMessage({type:'docs.list.request',requestId:3,force:'unrelated'}),{type:'docs.list.request',requestId:3},'Account refresh validation does not change document requests');
});
