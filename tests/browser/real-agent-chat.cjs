const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openControlView } = require('./control-view.cjs');

// Renders the agent chat screen from real team rooms (Human feedback 2026-10-29: the conversation was hard to read;
// Slack is the reference). AF_REAL_AGENT_CHAT names a JSON file { rooms, room: <messages.py room result> }.
exports.renderRealAgentChat = async function (page) {
  const file = process.env.AF_REAL_AGENT_CHAT;
  if (!file) throw new Error('Set AF_REAL_AGENT_CHAT to a JSON file with the rooms list and one room result');
  const out = process.env.AF_BROWSER_EVIDENCE_DIR;
  if (!out) throw new Error('Set AF_BROWSER_EVIDENCE_DIR to the visual evidence directory');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', { data: item })), message);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 883, height: 1019 });
  await openControlView(page, 'chat');
  await send({ type: 'team.rooms', rooms: data.rooms });
  const room = data.rooms[0].room;
  await send({ type: 'team.room.result', room, members: data.room.members, entries: data.room.entries, profiles: data.room.profiles });
  await page.locator('.agent-chat-message').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const blocks = await page.locator('.agent-chat-message:not([data-continued])').count();
  const lines = await page.locator('.agent-chat-message').count();
  assert.equal(lines, data.room.entries.length, 'every recorded message is shown');
  assert.equal(await page.locator('.agent-chat-avatar').count(), blocks, 'each block starts with its speaker avatar');
  await page.screenshot({ path: path.join(out, 'agent-chat-real.png') });
  await page.locator('.agent-chat-messages').evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: path.join(out, 'agent-chat-real-top.png') });
  console.log(`Rendered ${lines} real messages in ${blocks} blocks to ${out}`);
};
