const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function checkTranscriptAlignment(page) {
  const events = [
    { type: 'user', id: 'align-user', text: '더 해보세요.' },
    { type: 'assistant', id: 'align-prose', phase: 'commentary', text: '이어서 시험 범위를 넓히겠습니다. 진행 중인 수행자와 겹치지 않게 확인하겠습니다.' },
    { type: 'assistant', id: 'align-answer', phase: 'final', text: '기존 수행자에게 추가 시험 지시를 등록했습니다.\n\n- 영역별 목표를 **30개 이상 사례**로 확대했습니다.\n- 핵심 경합은 `seed` 순서를 바꾸어 확인합니다.\n- 종료와 취소 조합을 확인합니다.\n\n추가 지시는 현재 대기열에 접수되었으며, 기존 수행자의 안전한 작업 전환 시점에 전달됩니다. 시험 완료 결과는 아직 없습니다.\n\n기존 수행자와 루프는 그대로 유지했습니다.' },
    { type: 'activity', id: 'align-skill', category: 'command', phase: 'completed', text: 'cat /home/test/.codex/skills/agent/SKILL.md', output: '# Agent', durationMs: 0 },
    { type: 'activity', id: 'align-think', category: 'tool', kind: 'think', phase: 'completed', text: 'Reasoning', durationMs: 3000 },
    { type: 'activity', id: 'align-read', category: 'tool', kind: 'read', phase: 'completed', text: 'Read', target: 'state.json', durationMs: 0 },
    { type: 'activity', id: 'align-run', category: 'command', phase: 'completed', text: 'python3 scripts/check.py', output: 'ok', durationMs: 24 },
    { type: 'activity', id: 'align-card', category: 'command', phase: 'completed', text: 'python3 skills/agent/scripts/exec.py submit --agent work-card --role work --message "Update UI"', output: '{"agentId":"work-card","runId":"run-card"}' }
  ];
  await page.evaluate(timeline => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline })), events);
  await page.reload();
  await page.locator('[data-id="align-card"] .managed-agent-heading').waitFor();
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const post = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await settle();
  };
  const measurements = [];
  for (const [language, width] of [['ko', 772], ['ko', 420], ['en', 772], ['en', 420]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#ui-language').evaluate((control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('change'));
    }, language);
    for (const fontSize of [13, 16]) {
      await page.locator('#timeline').evaluate((element, size) => element.style.setProperty('--vscode-editor-font-size', size + 'px'), fontSize);
      for (const phase of ['completed', 'started', 'failed']) {
        await post({ type: 'run.state', running: phase === 'started' });
        await post({ type: 'run.activity', id: 'align-run', category: 'command', phase, text: 'python3 scripts/check.py', output: phase === 'failed' ? 'Error: fixture' : 'ok', durationMs: 24 });
        const geometry = await page.evaluate(() => {
          const firstTextLeft = element => {
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            let text;
            while ((text = walker.nextNode())) {
              if (!text.textContent.trim()) continue;
              const range = document.createRange();
              range.selectNodeContents(text);
              return range.getBoundingClientRect().left;
            }
          };
          const timeline = document.querySelector('#timeline');
          const contentLeft = timeline.getBoundingClientRect().left + parseFloat(getComputedStyle(timeline).paddingLeft);
          const paragraphStarts = [...document.querySelectorAll('.message-assistant p')].map(firstTextLeft);
          const rowStarts = [...document.querySelectorAll('.managed-agent-card, .transcript-marker')].map(element => element.getBoundingClientRect().left);
          const starts = [contentLeft, ...paragraphStarts, ...rowStarts];
          const labelStarts = [...document.querySelectorAll('[data-id="align-user"] > .message-content, .managed-agent-heading > strong')].map(firstTextLeft);
          const listStarts = [...document.querySelectorAll('[data-id="align-answer"] li')].map(firstTextLeft);
          const activityStarts = [...document.querySelectorAll('.act-verb')].map(firstTextLeft);
          const indicatorStarts = [...document.querySelectorAll('.act-icon, .act-mark')].map(element => element.getBoundingClientRect().left);
          const row = document.querySelector('[data-id="align-run"] .act-row');
          const icon = row.querySelector('.act-icon');
          const mark = row.querySelector('.act-mark');
          const verb = row.querySelector('.act-verb').getBoundingClientRect();
          const target = row.querySelector('.act-target').getBoundingClientRect();
          const error = row.parentElement.querySelector('.act-error');
          return { starts, labelStarts, listStarts, activityStarts, indicatorStarts, paragraphCount: paragraphStarts.length, contentLeft,
            height: row.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(row).lineHeight),
            iconVisible: getComputedStyle(icon).visibility === 'visible', markVisible: getComputedStyle(mark).visibility === 'visible',
            iconRight: icon.getBoundingClientRect().right, markRight: mark.getBoundingClientRect().right, verbLeft: verb.left,
            targetLeft: target.left, errorLeft: error ? firstTextLeft(error) : null };
        });
        assert.ok(Math.max(...geometry.starts) - Math.min(...geometry.starts) <= 1,
          `Assistant paragraphs and cards retain the transcript edge (${language}, ${width}px, ${fontSize}px, ${phase}): ${geometry.starts}`);
        assert.ok(geometry.paragraphCount >= 4, 'Both commentary and final-answer paragraphs participate in alignment');
        assert.ok(Math.max(...geometry.labelStarts) - Math.min(...geometry.labelStarts) <= 1, 'Labels still align inside their marker or card gutter');
        assert.equal(geometry.listStarts.length, 3, 'Markdown keeps all list items');
        assert.ok(geometry.listStarts.every(left => left > geometry.contentLeft), 'Markdown lists keep their own indentation');
        assert.ok(geometry.activityStarts.every(left => Math.abs(left - geometry.listStarts[0]) <= 1),
          'Activity verbs align with the Markdown bullet text');
        assert.ok(geometry.indicatorStarts.every(left => left > geometry.contentLeft && left < geometry.listStarts[0]),
          'Activity icons and states are indented into the list-marker column');
        assert.ok(Math.max(...geometry.indicatorStarts) - Math.min(...geometry.indicatorStarts) <= 1,
          'Activity icons and states keep the same vertical starting line');
        assert.ok(geometry.height <= geometry.lineHeight + 1, 'The status gutter does not increase row height');
        assert.ok(geometry.iconRight <= geometry.verbLeft && geometry.markRight <= geometry.verbLeft, 'Leading indicators do not overlap the text');
        assert.equal(geometry.iconVisible, phase === 'completed', 'The action icon occupies the idle gutter');
        assert.equal(geometry.markVisible, phase !== 'completed', 'Progress and failure occupy the same gutter');
        if (geometry.errorLeft !== null) assert.ok(Math.abs(geometry.errorLeft - geometry.targetLeft) <= 1, 'Failure details still align with their target');
        measurements.push({ language, width, fontSize, phase, ...geometry });
        const artifactDir = process.env.AF_TRANSCRIPT_ALIGNMENT_ARTIFACT_DIR;
        if (artifactDir && fontSize === 13 && phase === 'completed') await page.locator('#timeline').screenshot({ path: path.join(artifactDir, `transcript-${language}-${width}.png`) });
      }
    }
  }
  const run = page.locator('[data-id="align-run"] .act-row');
  await run.click();
  assert.equal(await run.getAttribute('aria-expanded'), 'true', 'Rows still open their original detail');
  const detailStart = await page.locator('[data-id="align-run"] .act-detail').evaluate(element => element.getBoundingClientRect().left);
  assert.ok(Math.abs(detailStart - measurements.at(-1).targetLeft) <= 1, 'Expanded detail follows the target column');
  if (process.env.AF_TRANSCRIPT_ALIGNMENT_ARTIFACT_DIR) fs.writeFileSync(path.join(process.env.AF_TRANSCRIPT_ALIGNMENT_ARTIFACT_DIR, 'transcript-measurements.json'), JSON.stringify(measurements, null, 2));
}

module.exports = { checkTranscriptAlignment };
