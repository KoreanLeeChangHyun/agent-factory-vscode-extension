import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Tests may run inside an Agent Factory chat that already exported a live broker handoff.
for (const key of ['AGENT_FACTORY_SECRET_SOCKET', 'AGENT_FACTORY_SECRET_TOKEN', 'AGENT_FACTORY_SECRET_HELPER']) delete process.env[key];

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const output = await build({ entryPoints: [join(root, 'src/infrastructure/vscode/brokers/secret-broker.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node18' });
const module = { exports: {} };
new Function('module', 'exports', 'require', output.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { SecretBroker, secretHandoffEnvironment, secretHandoffKeys } = module.exports;

const helper = join(root, 'static/secret-run.py');
const demoValue = 'NOT_A_REAL_VALUE_demo_7f3c';
const id = '12345678-1234-1234-1234-123456789abc';

function memory() {
  const values = new Map(), state = new Map();
  return {
    values, state,
    vault: { get: async key => values.get(key), store: async (key, value) => { values.set(key, value); }, delete: async key => { values.delete(key); } },
    index: { get: key => state.get(key), update: async (key, value) => { state.set(key, value); } }
  };
}

async function seal(publicKeyPem, secret) {
  const der = Buffer.from(publicKeyPem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
  const publicKey = await webcrypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const aes = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const rawKey = await webcrypto.subtle.exportKey('raw', aes);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  return {
    key: Buffer.from(await webcrypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, rawKey)).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    data: Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, Buffer.from(secret))).toString('base64')
  };
}

function invoke(args, overrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [helper, ...args], { cwd: root, env: { ...process.env, ...secretHandoffEnvironment(), ...overrides }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout, stderr }));
  });
}

test('secure value messages accept a key name and ciphertext only', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  assert.deepEqual(parseClientMessage({ type: 'secret.prepare', id }), { type: 'secret.prepare', id });
  assert.equal(parseClientMessage({ type: 'secret.prepare', id: 'not-a-uuid' }), undefined);
  assert.equal(parseClientMessage({ type: 'secret.store', id, name: 'DEMO_TOKEN', value: demoValue }), undefined);
  assert.equal(parseClientMessage({ type: 'secret.store', id, name: '1BAD', key: 'YWJj', iv: 'YWJj', data: 'YWJj' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'secret.store', id, name: 'DEMO_TOKEN', key: 'YWJj', iv: 'YWJj', data: 'YWJj', value: demoValue }),
    { type: 'secret.store', id, name: 'DEMO_TOKEN', key: 'YWJj', iv: 'YWJj', data: 'YWJj' });
  // The management page lists names only and deletes by name.
  assert.deepEqual(parseClientMessage({ type: 'secret.list', name: 'DEMO_TOKEN' }), { type: 'secret.list' });
  assert.deepEqual(parseClientMessage({ type: 'secret.delete', name: 'DEMO_TOKEN', value: demoValue }), { type: 'secret.delete', name: 'DEMO_TOKEN' });
  assert.equal(parseClientMessage({ type: 'secret.delete', name: '../DEMO' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'control.view.open', view: 'secrets' }), { type: 'control.view.open', view: 'secrets' });
});

test('the management page sees registration and use times and deletes a key with its value', async () => {
  const storage = memory();
  const broker = new SecretBroker(() => storage.vault, () => storage.index);
  let changes = 0;
  const subscription = broker.onDidChange(() => { changes += 1; });
  try {
    await broker.start(helper);
    const before = Date.now();
    await broker.store('secret-manager', id, 'DEMO_TOKEN', await seal(broker.challenge('secret-manager', id), demoValue));
    const other = '22345678-1234-1234-1234-123456789abc';
    await broker.store('secret-manager', other, 'OTHER_TOKEN', await seal(broker.challenge('secret-manager', other), 'other-demo'));
    assert.equal(changes, 2);
    const [demo, second] = broker.entries();
    assert.equal(demo.name, 'DEMO_TOKEN');
    assert.equal(second.name, 'OTHER_TOKEN');
    assert.ok(demo.storedAt >= before && demo.usedAt === undefined);
    assert.ok(!JSON.stringify(broker.entries()).includes(demoValue), 'entries never carry a value');

    assert.equal((await invoke(['--secret', 'DEMO_TOKEN', '--', 'sh', '-c', 'exit 0'])).code, 0);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(broker.entries().find(entry => entry.name === 'DEMO_TOKEN').usedAt >= demo.storedAt);

    await broker.remove('DEMO_TOKEN');
    assert.deepEqual(broker.keys(), ['OTHER_TOKEN']);
    assert.deepEqual(secretHandoffKeys(), ['OTHER_TOKEN']);
    assert.ok(![...storage.values.values()].includes(demoValue), 'the value is deleted from secure storage');
    assert.ok(!JSON.stringify([...storage.state]).includes('DEMO_TOKEN'), 'its name and times are gone from workspace state');
    const deleted = await invoke(['--secret', 'DEMO_TOKEN', '--', 'sh', '-c', 'echo ran']);
    assert.match(deleted.stderr, /Unknown secure value key: DEMO_TOKEN/);
    await assert.rejects(broker.remove('1BAD'), /Invalid key/);
  } finally { subscription.dispose(); broker.dispose(); }
});

test('a sealed value is stored per workspace and only its key name is listed', async () => {
  const storage = memory();
  const broker = new SecretBroker(() => storage.vault, () => storage.index);
  try {
    await broker.store('panel-one', id, 'DEMO_TOKEN', await seal(broker.challenge('panel-one', id), demoValue));
    assert.deepEqual(broker.keys(), ['DEMO_TOKEN']);
    const [[storedKey, storedValue]] = [...storage.values];
    assert.match(storedKey, /^agentFactory\.secureValue\.[0-9a-f-]{36}\.DEMO_TOKEN$/);
    assert.equal(storedValue, demoValue);
    assert.ok(!JSON.stringify([...storage.state]).includes(demoValue), 'workspace state keeps key names only');
    // A challenge is single-use and bound to the panel that asked for it.
    const other = '22345678-1234-1234-1234-123456789abc';
    const sealed = await seal(broker.challenge('panel-one', other), demoValue);
    await assert.rejects(broker.store('panel-two', other, 'OTHER_TOKEN', sealed), /expired/);
    await assert.rejects(broker.store('panel-one', other, 'OTHER_TOKEN', sealed), /expired/);
    assert.deepEqual(broker.keys(), ['DEMO_TOKEN']);
  } finally { broker.dispose(); }
});

test('the helper runs a command with the value in its environment and redacts it from the output', async () => {
  const storage = memory();
  const used = [];
  const broker = new SecretBroker(() => storage.vault, () => storage.index, (names, executable) => used.push({ names, executable }));
  try {
    await broker.start(helper);
    await broker.store('panel-one', id, 'DEMO_TOKEN', await seal(broker.challenge('panel-one', id), demoValue));
    assert.deepEqual(secretHandoffKeys(), ['DEMO_TOKEN']);
    const result = await invoke(['--secret', 'DEMO_TOKEN', '--', 'sh', '-c', 'printf "%s|%s|%s" "$DEMO_TOKEN" "${#DEMO_TOKEN}" "$PWD"; printf "%s" "$DEMO_TOKEN" >&2; exit 3']);
    assert.deepEqual(result, { code: 3, stdout: `[redacted]|${demoValue.length}|${root}`, stderr: '[redacted]' });
    assert.deepEqual(used, [{ names: ['DEMO_TOKEN'], executable: 'sh' }]);

    const unknown = await invoke(['--secret', 'MISSING_TOKEN', '--', 'sh', '-c', 'echo ran']);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /Unknown secure value key: MISSING_TOKEN/);
    assert.equal(unknown.stdout, '');

    const forged = await invoke(['--secret', 'DEMO_TOKEN', '--', 'sh', '-c', 'echo ran'], { AGENT_FACTORY_SECRET_TOKEN: '0'.repeat(64) });
    assert.equal(forged.code, 1);
    assert.match(forged.stderr, /not authorized/);

    const usage = await invoke(['--', 'sh', '-c', 'echo ran']);
    assert.equal(usage.code, 2);
    assert.match(usage.stderr, /Usage/);
  } finally { broker.dispose(); }
  assert.deepEqual(secretHandoffEnvironment(), {});
});
