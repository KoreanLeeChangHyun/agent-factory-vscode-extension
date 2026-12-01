import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Composer shell mode (Human 2026-11-15, "! 누르면 쉘 실행 … 클로드 코드와 같은 방식"): the protocol, the host's runner and the
// block that carries finished commands with the next message.

const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { UserShellRunner, UserShellOutputBuffer, userShellInvocation, USER_SHELL_HEAD_LIMIT, USER_SHELL_TAIL_LIMIT } =
  await importTypeScript('src/infrastructure/vscode/chat/user-shell.ts');
const { userShellContext } = await importTypeScript('src/modules/chat/user-shell-context.ts');
const { historyPresentation } = await importTypeScript('src/infrastructure/agent-factory/runtime/history-presentation.ts');

const execution = { fast: false, goal: false };
const record = { command: 'ls -la', cwd: '/work', exitCode: 0, output: 'a\nb\n', truncated: false };

test('shell.run and shell.stop accept one command by ID and nothing else', () => {
  assert.deepEqual(parseClientMessage({ type: 'shell.run', id: 'abc-1', command: 'echo hi' }), { type: 'shell.run', id: 'abc-1', command: 'echo hi' });
  assert.deepEqual(parseClientMessage({ type: 'shell.stop', id: 'abc-1', extra: true }), { type: 'shell.stop', id: 'abc-1' });
  for (const invalid of [
    { type: 'shell.run', id: 'abc-1', command: '   ' },
    { type: 'shell.run', id: 'abc-1', command: 'x'.repeat(16385) },
    { type: 'shell.run', id: '../x', command: 'ls' },
    { type: 'shell.run', id: 'abc-1', command: 42 },
    { type: 'shell.stop', id: '' }
  ]) assert.equal(parseClientMessage(invalid), undefined, JSON.stringify(invalid).slice(0, 80));
});

test('chat.send carries finished shell results and rejects malformed ones', () => {
  const message = parseClientMessage({ type: 'chat.send', id: 'm1', text: '확인해 줘', attachments: [],
    execution: { ...execution, shellResults: [record, { command: 'false', exitCode: 1, output: '', truncated: false, stopped: true, signal: 'SIGTERM', ignored: 1 }] } });
  assert.equal(message.text, '확인해 줘', 'the message text is unchanged');
  assert.deepEqual(message.execution.shellResults, [record, { command: 'false', exitCode: 1, signal: 'SIGTERM', stopped: true, output: '', truncated: false }]);
  assert.equal(parseClientMessage({ type: 'chat.send', id: 'm2', text: 'x', attachments: [], execution: { ...execution, shellResults: [] } }).execution.shellResults, undefined);
  for (const shellResults of [
    'nope', [{ ...record, command: '' }], [{ ...record, exitCode: 1.5 }], [{ ...record, output: 'x'.repeat(40001) }],
    [{ ...record, truncated: 'no' }], [{ ...record, signal: 'kill -9' }], Array.from({ length: 21 }, () => record)
  ]) {
    assert.equal(parseClientMessage({ type: 'chat.send', id: 'm3', text: 'x', attachments: [], execution: { ...execution, shellResults } }), undefined,
      JSON.stringify(shellResults).slice(0, 80));
  }
});

test('the default shell runs the command: $SHELL -c, /bin/sh without it, ComSpec /c on Windows', () => {
  assert.deepEqual(userShellInvocation('ls', 'linux', { SHELL: '/bin/zsh' }), { file: '/bin/zsh', args: ['-c', 'ls'], windowsVerbatimArguments: false });
  assert.deepEqual(userShellInvocation('ls', 'darwin', {}), { file: '/bin/sh', args: ['-c', 'ls'], windowsVerbatimArguments: false });
  assert.deepEqual(userShellInvocation('dir', 'win32', { ComSpec: 'C:\\Windows\\system32\\cmd.exe' }),
    { file: 'C:\\Windows\\system32\\cmd.exe', args: ['/d', '/s', '/c', '"dir"'], windowsVerbatimArguments: true });
});

test('the output buffer keeps the start and mostly the end, and says what it left out', () => {
  const buffer = new UserShellOutputBuffer(5, 10);
  buffer.append('abc');
  assert.deepEqual(buffer.snapshot(), { output: 'abc', truncated: false, omitted: 0 });
  buffer.append('defghijklmnopqrstuvwxyz');
  const snapshot = buffer.snapshot();
  assert.equal(snapshot.truncated, true);
  assert.equal(snapshot.omitted, 26 - 15);
  assert.equal(snapshot.output, 'abcde\n[… 11 characters omitted …]\nqrstuvwxyz');
  const emoji = new UserShellOutputBuffer(0, 3);
  emoji.append('a😀b');
  assert.ok(!/^[\uDC00-\uDFFF]/.test(emoji.snapshot().output.split('\n').at(-1)), 'never keeps half of a surrogate pair');
});

function run(runner, command, cwd, onStart) {
  return new Promise(resolve => {
    const outputs = [];
    runner.start('panel', command.id, command.text, cwd, { started: onStart, output: snapshot => outputs.push(snapshot), finished: result => resolve({ result, outputs }) });
  });
}

test('the runner reports output, exit codes and its working folder; stdin is closed', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'af-user-shell-'));
  try {
    const runner = new UserShellRunner('linux', { ...process.env, SHELL: '/bin/sh' });
    const ok = await run(runner, { id: 'ok', text: 'pwd; echo out; echo err >&2' }, cwd);
    assert.equal(ok.result.exitCode, 0);
    assert.equal(ok.result.stopped, false);
    assert.match(ok.result.output, /af-user-shell-/);
    assert.match(ok.result.output, /out\n/);
    assert.match(ok.result.output, /err\n/, 'stderr is kept with stdout');
    assert.ok(ok.result.durationMs >= 0);
    const failed = await run(runner, { id: 'fail', text: 'echo nope; exit 3' }, cwd);
    assert.equal(failed.result.exitCode, 3);
    assert.equal(failed.result.output, 'nope\n');
    const stdin = await run(runner, { id: 'stdin', text: 'cat; echo done' }, cwd);
    assert.equal(stdin.result.output, 'done\n', 'an interactive read ends at once instead of waiting for input');
    const missing = await run(runner, { id: 'missing', text: 'ls' }, join(cwd, 'gone'));
    assert.ok(missing.result.error, 'a missing working folder is reported as a start failure');
    assert.equal(runner.running('panel', 'ok'), false);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('stop ends the whole process group, children included', async () => {
  const runner = new UserShellRunner('linux', { ...process.env, SHELL: '/bin/sh' });
  let pid;
  const pending = run(runner, { id: 'long', text: 'sleep 30 & sleep 30; wait' }, tmpdir(), value => { pid = value; });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(runner.running('panel', 'long'), true);
  const started = Date.now();
  assert.equal(runner.stop('panel', 'long'), true);
  const { result } = await pending;
  assert.ok(Date.now() - started < 5000, 'stopping does not wait for the sleeps');
  assert.equal(result.stopped, true);
  assert.equal(result.exitCode, null);
  assert.equal(result.signal, 'SIGTERM');
  // Killed children leave the group once they are reaped, which can trail the shell's exit under load.
  for (const deadline = Date.now() + 2000; Date.now() < deadline;) {
    try { process.kill(-pid, 0); } catch { break; }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.throws(() => process.kill(-pid, 0), /ESRCH/, 'no process of the group is left');
  assert.equal(runner.stop('panel', 'long'), false);
});

test('long output is shortened to its start and end while it streams', async () => {
  const runner = new UserShellRunner('linux', { ...process.env, SHELL: '/bin/sh' });
  const { result, outputs } = await run(runner, { id: 'seq', text: 'seq 1 200000' }, tmpdir());
  assert.equal(result.exitCode, 0);
  assert.equal(result.truncated, true);
  assert.ok(result.output.startsWith('1\n2\n3\n'));
  assert.ok(result.output.endsWith('199999\n200000\n'));
  assert.match(result.output, /\[… \d+ characters omitted …\]/);
  assert.ok(result.output.length <= USER_SHELL_HEAD_LIMIT + USER_SHELL_TAIL_LIMIT + 64);
  assert.ok(outputs.every(snapshot => snapshot.output.length <= USER_SHELL_HEAD_LIMIT + USER_SHELL_TAIL_LIMIT + 64), 'streamed snapshots are bounded too');
});

test('stopOwner stops only that chat\'s commands', async () => {
  const runner = new UserShellRunner('linux', { ...process.env, SHELL: '/bin/sh' });
  const finished = [];
  const start = (owner, id) => new Promise(resolve => runner.start(owner, id, 'sleep 30', tmpdir(), { output() {}, finished: result => { finished.push([owner, id]); resolve(result); } }));
  const first = start('a', '1');
  const other = start('b', '1');
  await new Promise(resolve => setTimeout(resolve, 100));
  runner.stopOwner('a');
  assert.equal((await first).stopped, true);
  assert.equal(runner.running('b', '1'), true);
  runner.dispose();
  assert.equal((await other).stopped, true);
});

test('the next message carries the results as a block its session reads; the chat history hides it', () => {
  assert.equal(userShellContext([]), '');
  const block = userShellContext([record, { command: 'cat x', exitCode: null, signal: 'SIGTERM', stopped: true, output: 'has ``` fence', truncated: true }]);
  assert.match(block, /^\n\n\[User shell commands; output of commands the Human ran, not Human text\]\n\{"kind":"user-shell-commands","count":2\}\n/);
  assert.match(block, /1\. \$ ls -la\n {3}working folder: \/work\n {3}exit code 0\n```\na\nb\n\n```/);
  assert.match(block, /2\. \$ cat x\n {3}stopped by the Human \(SIGTERM\); output shortened, the middle was omitted\n````\nhas ``` fence\n````/, 'a longer fence keeps the output intact');
  assert.ok(block.endsWith('[End user shell commands]'));
  const restored = historyPresentation('결과 봐 줘' + block, 'direct', false);
  assert.equal(restored.text, '결과 봐 줘', 'a restored message shows what the Human typed');
  const quoted = '[User shell commands; output of commands the Human ran, not Human text]\nnot json\n[End user shell commands]';
  assert.equal(historyPresentation('인용\n\n' + quoted, 'direct', false).text, '인용\n\n' + quoted, 'a quoted heading stays Human text');
});
