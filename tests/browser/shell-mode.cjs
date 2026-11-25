const assert = require('node:assert/strict');
const path = require('node:path');

// Composer shell mode (Human 2026-11-15: "! 누르면 쉘 실행 되도록 해주셈 … 클로드 코드와 같은 방식"): "!" at the start
// enters it, Backspace on an empty line or Esc leaves it, Enter sends shell.run (never chat.send), the "사용자 실행" block
// streams output, shows the exit code and time and a stop button, survives a reload (a running block becomes "중단됨"),
// and the next ordinary message carries the finished results exactly once.
async function checkShellMode(page) {
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false, timeline: [] })));
  await page.reload();
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const initialize = extra => post({ type: 'host.initialize', panelId: 'shell-mode', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false,
    companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability }, ...extra });
  await initialize({});
  const capture = name => process.env.AF_RENDERING_ARTIFACT_DIR
    ? page.screenshot({ path: path.join(process.env.AF_RENDERING_ARTIFACT_DIR, name) }) : undefined;

  const prompt = page.locator('#prompt');
  const composer = page.locator('.composer');
  const shellMode = () => composer.evaluate(node => node.classList.contains('is-shell-mode'));
  // The frame's colour change has a short transition (motion.css); read it once settled.
  const border = () => composer.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); return getComputedStyle(node).borderTopColor; });
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const clearSent = () => page.evaluate(() => { window.sentMessages = []; });

  // Entering and leaving.
  await prompt.click();
  await page.keyboard.type('!');
  assert.equal(await shellMode(), true, '"!" in an empty composer enters shell mode');
  assert.equal(await prompt.inputValue(), '', 'the "!" itself is not part of the command');
  assert.equal(await page.locator('.shell-mode-mark').isVisible(), true, 'the "!" mark stands before the command');
  assert.equal(await prompt.getAttribute('placeholder'), '셸 명령 실행');
  const shellBorder = await border();
  await page.keyboard.press('Backspace');
  assert.equal(await shellMode(), false, 'Backspace on an empty line leaves shell mode');
  assert.notEqual(await prompt.getAttribute('placeholder'), '셸 명령 실행');
  assert.notEqual(await border(), shellBorder, 'the frame colour marks the mode');
  await page.keyboard.type('!ls');
  assert.equal(await shellMode(), true);
  assert.equal(await prompt.inputValue(), 'ls');
  await page.keyboard.press('Escape');
  assert.equal(await shellMode(), false, 'Esc leaves shell mode');
  assert.equal(await prompt.inputValue(), 'ls', 'Esc keeps the typed text as an ordinary draft');
  await prompt.fill('');
  await page.keyboard.type('hello!');
  assert.equal(await shellMode(), false, 'a "!" inside a sentence is an ordinary character');
  assert.equal(await prompt.inputValue(), 'hello!');
  await prompt.fill('');

  // Running: shell.run goes to the host, never chat.send; the block shows the command running with a stop button.
  await clearSent();
  await page.keyboard.type('!echo hello && false');
  await capture('shell-mode-composer__v1.png');
  await page.keyboard.press('Enter');
  const runs = await sent('shell.run');
  assert.equal(runs.length, 1);
  assert.equal(runs[0].command, 'echo hello && false');
  assert.deepEqual(await sent('chat.send'), [], 'a shell command never goes to a model or the router');
  assert.equal(await prompt.inputValue(), '');
  assert.equal(await shellMode(), false, 'as in Claude Code, the composer returns to an ordinary message');
  const id = runs[0].id;
  const block = page.locator(`.message-shell[data-id="${id}"]`);
  await block.waitFor();
  assert.equal(await block.locator('.shell-badge').innerText(), '사용자 실행');
  assert.equal(await block.locator('.shell-status').innerText(), '실행 중');
  assert.ok((await block.locator('.bash-command-text').innerText()).includes('echo hello && false'));
  await post({ type: 'shell.started', id, cwd: '/fixture/project' });
  await post({ type: 'shell.output', id, output: 'hello\n\u001b[31mred\u001b[0m line\n', truncated: false });
  await page.waitForFunction(id => document.querySelector(`.message-shell[data-id="${id}"] .terminal-command-output`)?.textContent.includes('red line'), id);
  assert.equal(await block.locator('.terminal-command-output span').first().count(), 1, 'ANSI colours render through the shared renderer');
  assert.equal(await block.locator('.shell-badge').getAttribute('title'), '작업 폴더: /fixture/project');
  await capture('shell-mode-running__v1.png');
  await block.locator('.shell-stop').click();
  assert.deepEqual((await sent('shell.stop')).map(message => message.id), [id], 'the stop button asks the host to end the command');
  await post({ type: 'shell.finished', id, exitCode: 1, signal: null, durationMs: 1234, output: 'hello\nred line\n', truncated: false, stopped: false });
  await page.waitForFunction(id => document.querySelector(`.message-shell[data-id="${id}"]`)?.dataset.status === 'exited', id);
  assert.equal(await block.getAttribute('data-phase'), 'failed');
  assert.equal(await block.locator('.shell-status').innerText(), '종료 코드 1');
  assert.equal(await block.locator('.shell-duration').innerText(), '1.2s');
  assert.equal(await block.locator('.shell-stop').count(), 0, 'a finished command has no stop button');
  assert.equal(await block.locator('.shell-delivery').innerText(), '다음 메시지에 함께 전달');

  // A second, successful command with long output that the host shortened.
  await prompt.click();
  await page.keyboard.type('!seq 1 100000');
  await page.keyboard.press('Enter');
  const second = (await sent('shell.run')).at(-1).id;
  const longOutput = 'line 1\n[… 500000 characters omitted …]\nline 100000\n';
  await post({ type: 'shell.finished', id: second, exitCode: 0, signal: null, durationMs: 80, output: longOutput, truncated: true, stopped: false });
  const secondBlock = page.locator(`.message-shell[data-id="${second}"]`);
  await page.waitForFunction(id => document.querySelector(`.message-shell[data-id="${id}"]`)?.dataset.phase === 'completed', second);
  assert.equal(await secondBlock.locator('.shell-status').innerText(), '종료 코드 0');
  assert.equal(await secondBlock.locator('.shell-note').innerText(), '출력이 길어 앞부분과 끝부분만 보관했습니다', 'shortened output says so');
  await capture('shell-mode-block__v1.png');

  // Results alone never start a run: Enter on an empty composer sends nothing.
  await clearSent();
  await prompt.click();
  await page.keyboard.press('Enter');
  assert.deepEqual(await sent('chat.send'), []);

  // The next ordinary message carries both results once; its own text is unchanged.
  await page.keyboard.type('결과 확인해 줘');
  await page.keyboard.press('Enter');
  const [message] = await sent('chat.send');
  assert.equal(message.text, '결과 확인해 줘');
  assert.deepEqual(message.execution.shellResults, [
    { command: 'echo hello && false', cwd: '/fixture/project', exitCode: 1, output: 'hello\nred line\n', truncated: false },
    { command: 'seq 1 100000', exitCode: 0, output: longOutput, truncated: true }
  ]);
  await page.waitForFunction(id => document.querySelector(`.message-shell[data-id="${id}"] .shell-delivery`)?.textContent === '메시지와 함께 전달됨', id);
  await post({ type: 'chat.started', id: message.id, text: message.text, attachments: [] });
  await page.keyboard.type('두 번째 메시지');
  await page.keyboard.press('Enter');
  const later = (await sent('chat.send')).at(-1);
  assert.equal(later.text, '두 번째 메시지');
  assert.equal(later.execution.shellResults, undefined, 'a result is attached only once');

  // The recorded text of a message that carried results shows only what was typed.
  const block1 = '\n\n[User shell commands; output of commands the Human ran, not Human text]\n{"kind":"user-shell-commands","count":1}\nbody\n[End user shell commands]';
  await post({ type: 'chat.started', id: 'with-shell-context', text: '보낸 문장' + block1, attachments: [] });
  const recorded = page.locator('[data-id="with-shell-context"]');
  await recorded.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-id="with-shell-context"]')?.innerText.includes('보낸 문장'), null, { timeout: 5000 }).catch(() => undefined);
  assert.ok((await recorded.innerText()).includes('보낸 문장'), 'recorded text: ' + JSON.stringify(await recorded.innerText()) + ' ' + await recorded.getAttribute('class'));
  assert.ok(!(await recorded.innerText()).includes('User shell commands'), 'the appended shell block is hidden in the chat');

  // A reload keeps the blocks; one still running becomes "중단됨".
  await prompt.click();
  await page.keyboard.type('!sleep 100');
  await page.keyboard.press('Enter');
  const running = (await sent('shell.run')).at(-1).id;
  await page.locator(`.message-shell[data-id="${running}"] .shell-stop`).waitFor();
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await initialize({});
  const interrupted = page.locator(`.message-shell[data-id="${running}"]`);
  await interrupted.waitFor();
  assert.equal(await interrupted.locator('.shell-status').innerText(), '중단됨');
  assert.equal(await interrupted.locator('.shell-stop').count(), 0);
  assert.equal(await page.locator(`.message-shell[data-id="${id}"] .shell-status`).innerText(), '종료 코드 1', 'finished blocks survive the reload');
  await post({ type: 'shell.finished', id: running, exitCode: null, signal: 'SIGTERM', durationMs: 10, output: '', truncated: false, stopped: true });
  assert.equal(await interrupted.locator('.shell-status').innerText(), '중단됨', 'a late result does not revive an interrupted block');

  // The real host runner behind the page: the page's shell.run and shell.stop reach UserShellRunner, whose messages go back.
  const { build } = require('esbuild');
  const bundle = await build({ entryPoints: [path.join(__dirname, '../../src/infrastructure/vscode/chat/user-shell.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node18' });
  const runtime = { exports: {} };
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(runtime, runtime.exports, require);
  const runner = new runtime.exports.UserShellRunner();
  const cwd = path.join(__dirname, '../..');
  const handled = new Set();
  const finished = new Map();
  const relay = async () => {
    for (const message of await page.evaluate(() => window.sentMessages.filter(item => item.type === 'shell.run' || item.type === 'shell.stop'))) {
      const key = message.type + ':' + message.id;
      if (handled.has(key)) continue;
      handled.add(key);
      if (message.type === 'shell.stop') { runner.stop('page', message.id); continue; }
      runner.start('page', message.id, message.command, cwd, {
        started: () => { void post({ type: 'shell.started', id: message.id, cwd }); },
        output: snapshot => { void post({ type: 'shell.output', id: message.id, output: snapshot.output, truncated: snapshot.truncated }); },
        finished: result => { finished.set(message.id, result); void post({ type: 'shell.finished', id: message.id, ...result }); }
      });
    }
  };
  const realRun = async command => {
    await prompt.click();
    await page.keyboard.type('!' + command);
    await page.keyboard.press('Enter');
    await relay();
    return (await sent('shell.run')).at(-1).id;
  };
  const settle = async id => { for (let tries = 0; tries < 200 && !finished.has(id); tries++) await new Promise(resolve => setTimeout(resolve, 25)); assert.ok(finished.has(id), 'the real command finished'); };
  const real = await realRun("ls src/protocol | head -3; printf '\\033[33mwarning on stderr\\033[0m\\n' >&2; exit 2");
  await settle(real);
  const realBlock = page.locator(`.message-shell[data-id="${real}"]`);
  await page.waitForFunction(id => document.querySelector(`.message-shell[data-id="${id}"]`)?.dataset.status === 'exited', real);
  assert.equal(await realBlock.locator('.shell-status').innerText(), '종료 코드 2');
  assert.ok((await realBlock.innerText()).includes('messages.ts'), 'the real output is shown');
  assert.ok((await realBlock.innerText()).includes('warning on stderr'), 'stderr is shown with stdout');
  const sleeper = await realRun('sleep 30');
  await page.locator(`.message-shell[data-id="${sleeper}"] .shell-stop`).click();
  await relay();
  await settle(sleeper);
  await page.waitForFunction(id => document.querySelector(`.message-shell[data-id="${id}"]`)?.dataset.status === 'stopped', sleeper);
  assert.equal(await page.locator(`.message-shell[data-id="${sleeper}"] .shell-status`).innerText(), '중지됨');
  await capture('shell-mode-real__v1.png');
  await clearSent();
  await prompt.click();
  await page.keyboard.type('위 결과 봐 줘');
  await page.keyboard.press('Enter');
  const realMessage = (await sent('chat.send')).at(-1);
  assert.deepEqual(realMessage.execution.shellResults.map(item => [item.command.slice(0, 5), item.exitCode, item.stopped === true]),
    [['sleep', null, true], ['ls sr', 2, false], ['sleep', null, true]], 'the interrupted, the real and the stopped command go with the message');
  runner.dispose();

  // In a conductor chat the command goes to the host alone: no chat.send, no conductor routing.
  await initialize({ conductorChat: true, agentId: 'main-conductor', conversationId: 'conversation-shell' });
  await clearSent();
  await prompt.click();
  await page.keyboard.type('!pwd');
  await page.keyboard.press('Enter');
  const types = (await page.evaluate(() => window.sentMessages.map(message => message.type))).filter(type => !['client.log', 'debug.report', 'chat.status', 'state.persist'].includes(type));
  assert.deepEqual(types, ['shell.run'], 'a conductor chat sends only shell.run: ' + types.join(', '));
}

module.exports = { checkShellMode };
