const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openControlView } = require('./control-view.cjs');

// Read-only visual check of normalized records from an existing project ledger.
// This exercises the renderer with real data; it does not claim Extension Host E2E coverage.
exports.renderRealUsage = async function (page) {
  const file = process.env.AF_REAL_USAGE;
  if (!file) throw new Error('Set AF_REAL_USAGE to a JSON file with normalized usage runs and issues');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = process.env.AF_BROWSER_EVIDENCE_DIR;
  if (!out) throw new Error('Set AF_BROWSER_EVIDENCE_DIR to the visual evidence directory');
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 1100, height: 850 });
  await openControlView(page, 'dashboard');
  const requestId = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'usage.request').at(-1).requestId);
  await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), { type: 'usage.report', requestId, ...data });
  const accountRequestId=await page.evaluate(()=>window.sentMessages.filter(item=>item.type==='usage.account.request').at(-1).requestId);
  await page.evaluate(message=>window.dispatchEvent(new MessageEvent('message',{data:message})),{type:'usage.account.report',requestId:accountRequestId,accounts:data.accounts||[]});
  if(data.accounts) {
    assert.equal(await page.locator('.dashboard-account-table [data-account-window]').count(),data.accounts.reduce((sum,item)=>sum+item.windows.length,0));
    for(const account of data.accounts) for(const window of account.windows) {
      const cell=page.locator(`[data-account-window=${JSON.stringify(window.id)}]`);
      assert.equal(await cell.locator('progress').getAttribute('value'),String(100-window.usedPercent));
      if(window.durationMinutes===300||window.durationMinutes===10080) {
        const row=cell.locator('..');
        assert.equal(await row.locator('[data-account-period="fiveHour"]').count(),1);
        assert.equal(await row.locator('[data-account-period="week"]').count(),1);
      }
    }
  }
  await page.locator('[data-dashboard-field="period"]').selectOption('all');
  await page.locator('[data-dashboard-field="unit"]').selectOption('hour');
  const runs = [...new Map(data.runs.map(run => [run.agentId + '/' + run.runId, run])).values()];
  for (const key of ['inputTokens', 'outputTokens', 'cachedInputTokens']) {
    const values = runs.map(run => run.measurement?.tokens?.[key]).filter(value => Number.isSafeInteger(value) && value >= 0);
    const expected = values.length ? values.reduce((sum, value) => sum + value, 0).toLocaleString('ko') : '미확인';
    assert.equal(await page.locator(`[data-metric="${key}"] .dashboard-stat-value`).innerText(), expected);
  }
  const groups = new Set(runs.map(run => JSON.stringify([run.measurement?.provider || '', run.measurement?.model || ''])));
  assert.equal(await page.locator('.dashboard-breakdown .dashboard-table tbody tr').count(), groups.size);
  assert.equal(await page.locator('#control-dashboard .dashboard-run, #control-usage').count(), 0);
  await page.evaluate(() => document.fonts.ready);
  const layout=[];
  for (const [width, height] of [[1100, 850], [910, 1018], [842, 982], [465, 780], [360, 700]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('#control-dashboard').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    layout.push(await page.locator('#control-dashboard').evaluate((node,viewport)=>{
      const box=selector=>node.querySelector(selector)?.getBoundingClientRect();
      const font=selector=>getComputedStyle(node.querySelector(selector)).fontSize;
      return {...viewport,scrollHeight:node.scrollHeight,clientHeight:node.clientHeight,scrollDistance:Math.max(0,node.scrollHeight-node.clientHeight),accountHeight:box('.dashboard-accounts').height,tableHeight:box('.dashboard-account-table').height,historyHeight:box('.dashboard-account-history')?.height,projectTop:box('.dashboard-project-title').top-node.getBoundingClientRect().top+node.scrollTop,quotaFont:font('.dashboard-quota-value'),tableFont:font('.dashboard-account-table'),statFont:font('.dashboard-stat-value'),axisFont:font('.dashboard-axis-label'),totalFont:font('.dashboard-account-total'),contentBottom:box('.dashboard-breakdown').bottom-node.getBoundingClientRect().top+node.scrollTop};
    },{width,height}));
    if(process.env.AF_DASHBOARD_REQUIRE_FIT==='1'&&width>=800) {
      assert.equal(await page.locator('#control-dashboard').evaluate(node=>node.scrollHeight<=node.clientHeight+1),true,`All dashboard content fits at ${width}x${height}`);
      const panel=await page.locator('#control-dashboard').boundingBox(),lastRow=await page.locator('.dashboard-breakdown tbody tr').last().boundingBox();
      assert.ok(lastRow.y+lastRow.height<=panel.y+panel.height,'The last model row is inside the viewport');
      assert.ok(!['hidden','clip'].includes(await page.locator('#control-dashboard').evaluate(node=>getComputedStyle(node).overflowY)),'Fitting does not hide overflowing content');
      assert.equal(await page.locator('.dashboard-breakdown .dashboard-table-wrap').evaluate(node=>node.scrollHeight<=node.clientHeight+1),true,'All model rows are shown without an inner vertical scrollbar');
    }
    assert.equal(await page.locator('.dashboard-plot').evaluateAll(plots=>plots.every(plot=>{
      const labels=[...plot.querySelectorAll('.dashboard-axis-label[text-anchor="end"]')],groups=new Map();
      for(const label of labels){const key=label.getAttribute('x');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(label.getBoundingClientRect());}
      return [...groups.values()].every(group=>group.sort((a,b)=>a.top-b.top).every((box,index)=>!index||group[index-1].bottom<=box.top+1));
    })),true,'The smaller plots keep their axis labels legible without overlap');
    await page.screenshot({ path: path.join(out, `real-usage-${width}.png`), fullPage: true });
    await page.locator('#control-dashboard').evaluate(node=>{node.scrollTop=node.scrollHeight;});
    await page.screenshot({path:path.join(out,`real-usage-${width}-project.png`),fullPage:true});
    await page.locator('#control-dashboard').evaluate(node=>{node.scrollTop=0;});
  }
  fs.writeFileSync(path.join(out,'layout.json'),JSON.stringify(layout,null,2)+'\n');
  console.log(`Real ledger renderer: ${runs.length} runs, ${groups.size} provider/model groups; exact sums and five viewport widths checked`);
};
