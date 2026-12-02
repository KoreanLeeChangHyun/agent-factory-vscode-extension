import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTypeScript } from '../support/import-typescript.mjs';
const {readLocalTokenHistory}=await importTypeScript('src/infrastructure/agent-factory/providers/accounts/token-history.ts');
const {defaultPythonCommand}=await importTypeScript('src/infrastructure/agent-factory/providers/setup/process-environment.ts');
const execute=promisify(execFile),script=fileURLToPath(new URL('../../static/provider-token-history.py',import.meta.url));
async function fixture(t,extension) {
  const file=join(tmpdir(),'af-token-history-'+randomUUID()+extension);
  t.after(()=>rm(file,{force:true}));return file;
}
test('Claude historical records deduplicate streamed/resumed messages, include cache once and use UTC dates',async t=>{
  const file=await fixture(t,'.jsonl');
  const record=(id,output,timestamp='2026-10-18T00:30:00+09:00')=>({type:'assistant',timestamp,uuid:randomUUID(),message:{id,content:'PRIVATE MESSAGE',usage:{input_tokens:10,cache_read_input_tokens:20,cache_creation_input_tokens:30,output_tokens:output}}});
  await writeFile(file,[record('one',2),record('one',8),record('one',8),record('two',1,'2026-10-18T12:00:00Z'),{type:'user',message:'PRIVATE USER'}].map(JSON.stringify).join('\n'));
  const before=await readFile(file),history=await readLocalTokenHistory('claude',{roots:[file],script});
  assert.deepEqual(history,{scope:'local',partial:false,daily:[{date:'2026-10-17',tokens:68},{date:'2026-10-18',tokens:61}]});
  assert.equal(JSON.stringify(history).includes('PRIVATE'),false);
  assert.deepEqual(await readFile(file),before,'Reading never modifies provider records');
});
test('missing, malformed and invalid counters never become invented zero usage',async t=>{
  const file=await fixture(t,'.jsonl');
  await writeFile(file,JSON.stringify({type:'assistant',timestamp:'2026-10-18T01:00:00Z',message:{id:'missing',usage:{input_tokens:10,output_tokens:2}}})+'\n{"type":');
  assert.deepEqual(await readLocalTokenHistory('claude',{roots:[file],script}),{scope:'local',partial:true,daily:[]});
  assert.deepEqual(await readLocalTokenHistory('claude',{roots:[file+'.absent'],script}),{scope:'local',partial:false,daily:[]});
});
const integer=value=>{let n=BigInt(value),result=[];do{const b=Number(n&127n);n>>=7n;result.push(b|(n?128:0));}while(n);return Buffer.from(result);};
const numeric=(key,value)=>Buffer.concat([integer(key*8),integer(value)]);
const bytes=(key,value)=>{const data=Buffer.from(value);return Buffer.concat([integer(key*8+2),integer(data.length),data]);};
const proto=(...values)=>Buffer.concat(values);
test('Antigravity SQLite accounting deduplicates generations/steps and copies, counts retry usage and preserves unknown dates',async t=>{
  const file=await fixture(t,'.db'),copy=await fixture(t,'.db');
  const usage=id=>proto(numeric(2,10),numeric(3,12),numeric(4,4),numeric(5,6),numeric(9,5),numeric(10,7),bytes(11,id),bytes(12,'provider-message-one'));
  const timestamp=proto(numeric(1,Date.parse('2026-10-18T12:00:00Z')/1000));
  const generation=proto(bytes(1,proto(bytes(4,usage('response-one')),bytes(9,proto(bytes(4,timestamp))))));
  const retry=proto(numeric(2,2),numeric(3,3),bytes(11,'response-two'));
  const stepUsage=proto(numeric(2,10),numeric(3,12),numeric(4,4),numeric(5,6),bytes(12,'provider-message-one'));
  const step=proto(bytes(9,stepUsage),bytes(8,timestamp),bytes(28,proto(bytes(2,retry))));
  const undated=proto(bytes(1,proto(bytes(4,proto(numeric(2,1),bytes(11,'undated'))))));
  const setup="import sqlite3,sys,base64; c=sqlite3.connect(sys.argv[1]); c.execute('CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)'); c.execute('CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB)'); c.executemany('INSERT INTO gen_metadata VALUES (?,?)',[(0,base64.b64decode(sys.argv[2])),(1,base64.b64decode(sys.argv[3])),(2,b'\\xff')]); c.execute('INSERT INTO steps VALUES (0,?)',(base64.b64decode(sys.argv[4]),)); c.commit(); c.close()";
  await execute(defaultPythonCommand(),['-c',setup,file,generation.toString('base64'),undated.toString('base64'),step.toString('base64')]);
  await copyFile(file,copy);
  const hash=async()=>createHash('sha256').update(await readFile(file)).digest('hex'),before=await hash();
  const history=await readLocalTokenHistory('antigravity',{roots:[file,copy],script});
  assert.deepEqual(history,{scope:'local',partial:true,daily:[{date:'2026-10-18',tokens:37}]});
  assert.equal(await hash(),before,'SQLite stays read-only');
});
test('a failed reader or invalid helper response is visibly unavailable without exposing stderr',async()=>{
  const failed=await readLocalTokenHistory('antigravity',{roots:[],script,runner:async()=>{throw new Error('PRIVATE');}});
  assert.deepEqual(failed,{scope:'local',partial:true,issue:'fetch-failed',daily:[]});
  const invalid=await readLocalTokenHistory('claude',{roots:[],script,runner:async()=>({stdout:JSON.stringify({scope:'local',daily:[{date:'2026-02-31',tokens:1}]})})});
  assert.equal(invalid.issue,'fetch-failed');
});
