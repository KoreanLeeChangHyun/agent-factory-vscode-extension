import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

const {codexWindows,codexHistory,claudeWindows,createAccountUsageReader} = await importTypeScript('src/infrastructure/agent-factory/providers/provider-account-usage.ts');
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

test('account requests reject invalid refresh controls and never accept credential or path input', () => {
  const message={type:'usage.account.request',requestId:3,force:true};
  assert.deepEqual(parseClientMessage({...message,token:'secret',provider:'evil',credentialPath:'/tmp/x'}),message);
  for(const extra of [{requestId:-1},{requestId:1.5},{force:'true'},{force:1}])assert.equal(parseClientMessage({...message,...extra}),undefined);
  assert.deepEqual(parseClientMessage({type:'docs.list.request',requestId:3,force:'unrelated'}),{type:'docs.list.request',requestId:3},'Account refresh validation does not change document requests');
});
