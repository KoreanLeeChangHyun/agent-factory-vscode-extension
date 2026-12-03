import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { workUnitContextText } = await importTypeScript('src/modules/work-units/index.ts');
test('carry only conversation content from raw, wrapped and JSON messages', () => {
  assert.equal(workUnitContextText('테스트\n[Agent Factory administrator command handoff]\nsecret instructions'), '테스트');
  assert.equal(workUnitContextText('테스트\n[Agent Factory secure values]\nRegistered keys: DEMO_TOKEN.'), '테스트');
  assert.equal(workUnitContextText('header<agent-factory-request>요구사항\n[Agent Factory administrator command handoff]\ncommands</agent-factory-request>footer'), '요구사항');
  assert.equal(workUnitContextText(JSON.stringify({ resultText: '결정', status: 'completed', resultPath: '/runtime' })), '결정');
  assert.equal(workUnitContextText('These are the current Agent Factory fixed instructions.\nrole only'), '');
  assert.equal(workUnitContextText('Keep `code` and requirements.'), 'Keep `code` and requirements.');
});
// Branch names are the plugin's since unit P15 (K32): plugin tests/runtime/test_conductor_work_units.py holds the cases
// (" My task " -> My-task, "로그인 수정 / API" -> 로그인-수정-API, "feature..@{x}.lock" -> feature-x-lock, "***" -> work).
test('the extension no longer names Work Unit branches', async () => {
  assert.equal((await importTypeScript('src/modules/work-units/index.ts')).workUnitBranch, undefined);
});
