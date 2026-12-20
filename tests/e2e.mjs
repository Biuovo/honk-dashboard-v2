// Browser end-to-end test over the Chrome DevTools Protocol. No npm dependencies.
// Usage: node e2e.mjs <panel-url> <screenshot-dir> [chrome-path]
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const [panelUrl, shotDir, chromeArg] = process.argv.slice(2);
if (!panelUrl || !shotDir) {
  console.error('usage: node e2e.mjs <panel-url> <screenshot-dir> [chrome-path]');
  process.exit(2);
}
const chromePath = chromeArg || process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assertions = [];
function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
  assertions.push(message);
}
async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
}

const debugPort = await freePort();
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'honk-panel-e2e-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--metrics-recording-only',
  `--remote-debugging-port=${debugPort}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, 'about:blank'
], { stdio: 'ignore' });
let socket;
try {
  let target = null;
  for (let i = 0; i < 120 && !target; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch (_) { /* chrome still starting */ }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('Chrome did not expose a DevTools page target.');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let nextId = 0;
  const pending = new Map();
  const pageErrors = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error) waiter.reject(new Error(`${waiter.method}: ${JSON.stringify(message.error)}`));
      else waiter.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') pageErrors.push(message.params.exceptionDetails?.text || 'uncaught exception');
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') pageErrors.push(message.params.args.map((a) => a.value || a.description || '').join(' '));
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
      pending.set(id, { resolve, reject, timer, method });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(`page evaluation failed: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    if (result.result?.subtype === 'error') throw new Error(`page error: ${result.result.description}`);
    return result.result?.value;
  }
  async function until(description, fn, timeout = 12000) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeout) {
      try { last = await fn(); if (last) return last; } catch (error) { last = error.message; }
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${description}; last=${JSON.stringify(last)}`);
  }
  const text = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const visible = (selector) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; })()`);
  const clearToasts = () => evaluate(`(() => { document.querySelectorAll('#toast-root .toast-item button').forEach((b) => b.click()); })()`);
  let screenshotsTaken = 0;
  async function screenshot(name) {
    await fs.mkdir(shotDir, { recursive: true });
    let shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    screenshotsTaken += 1;
    // The first capture after a fresh headless page can be an empty compositor
    // frame; capture once more so the saved screenshot is the painted page.
    if (screenshotsTaken === 1) shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    await fs.writeFile(path.join(shotDir, name), Buffer.from(shot.data, 'base64'));
    if (pageErrors.length) console.error('PAGE_ERRORS_AFTER_SCREENSHOT', name, pageErrors.join('; '));
  }
  async function setViewport(width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  }


  await send('Runtime.enable');
  await send('Page.enable');
  await setViewport(1440, 1000);
  await send('Page.navigate', { url: panelUrl });
  await until('v2 login visible', () => visible('.login-box'));
  await sleep(350);
  assert((await text('.login-copy h1')).includes('连接与去向'), 'login presents the v2 visual identity');
  assert(await evaluate(`document.documentElement.dataset.theme === 'light'`), 'system theme resolves to light in the default headless environment');
  await screenshot('01-login-light.png');

  await evaluate(`(() => { const u = document.querySelector('#login-username'); const p = document.querySelector('#login-password'); u.value = 'admin'; p.value = 'wrong'; u.dispatchEvent(new Event('input', { bubbles: true })); p.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.login-form').requestSubmit(); })()`);
  await until('wrong credentials error', async () => (await text('#login-error'))?.includes('不正确'));
  await evaluate(`(() => { const p = document.querySelector('#login-password'); p.value = 'correct horse battery'; p.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.login-form').requestSubmit(); })()`);
  await until('v2 overview live', async () => (await text('.hero-title-row h2')) === '运行中');
  await until('memory card populated', async () => (await text('.kpi-grid')).includes('MB'));
  await clearToasts();
  await sleep(700);
  const cloudShell = await evaluate(`(() => { const rail = getComputedStyle(document.querySelector('.side-rail')); const hero = getComputedStyle(document.querySelector('.hero-v2')); const orb = document.querySelector('.hero-orb'); return { palette: document.documentElement.dataset.palette, bg: getComputedStyle(document.body).backgroundColor, railBg: rail.backgroundImage, railBlur: rail.backdropFilter, railShadow: rail.boxShadow, heroShadow: hero.boxShadow, heroBg: hero.backgroundColor, heroImg: hero.backgroundImage, orbHidden: !orb || getComputedStyle(orb).display === 'none', legacyGlow: !!document.querySelector('.rail-glow') } })()`);
  assert(cloudShell.palette === 'cloud' && cloudShell.bg === 'rgb(245, 247, 250)', `Minimal Cloud is the first-run default with a crisp cloud-gray canvas (${JSON.stringify(cloudShell)})`);
  assert(cloudShell.railBg.includes('rgba(255, 255, 255') && cloudShell.railBlur.includes('blur(18px)') && cloudShell.railShadow === 'none', `light sidebar is translucent white glass with a hairline and no glow (${JSON.stringify(cloudShell)})`);
  assert(cloudShell.heroShadow === 'none' && cloudShell.heroImg === 'none' && cloudShell.heroBg === 'rgb(255, 255, 255)' && cloudShell.orbHidden && !cloudShell.legacyGlow, 'Minimal Cloud overview uses a flat white status band with no orb, glow or legacy rail element');
  assert((await evaluate(`document.querySelectorAll('.kpi-card').length`)) === 4, 'overview uses four prioritized KPI tiles instead of eight equal cards');
  assert((await text('.hero-chips')).includes('已运行'), 'hero shows meaningful runtime information');
  await until('cumulative destination ledger rendered', async () => (await text('.traffic-workbench')).includes('累计流量') && (await text('.traffic-workbench')).includes('GB'), 10000);
  assert((await text('.ledger-shelf')).includes('Proxy') && (await text('.ledger-shelf')).includes('直连') && !(await text('.ledger-shelf')).includes('HK 01'), 'cumulative shares use routed group/builtin rows and exclude duplicate per-node rows, matching official Honk semantics');
  await until('per-outbound five-second deltas visible inside cumulative composition', async () => (await text('.ledger-shelf')).includes('近 5 秒') && (await evaluate(`document.querySelectorAll('.ledger-card.changed').length`)) > 0 && (await text('.ledger-live')).includes('近 5 秒有新增'), 9000);
  assert(await evaluate(`!!document.querySelector('.traffic-workbench-grid.ledger-only') && !!document.querySelector('.ledger-visual') && !document.querySelector('.flow-lanes') && !document.querySelector('.flow-map') && !document.querySelector('.overview-modules')`), 'cumulative ledger stays in place while legacy lane diagrams and the four removed insight modules are absent');
  assert(await evaluate(`Array.from(document.querySelectorAll('.ledger-card-head > b')).every(el => !el.textContent.startsWith('其他'))`), 'every routed exit is listed in cumulative composition, never folded into an Other bucket');
  assert(await evaluate(`!document.querySelector('.traffic-head .sub') && !document.querySelector('.traffic-workbench .ledger-zone .zone-title small') && /^\\d+ 条活跃会话$/.test(document.querySelector('.live-flow-title small')?.textContent.trim() || '')`), 'traffic workbench carries data labels only: no explanatory paragraphs, only the live session count');
  if (process.env.EXPECT_UNASSIGNED === '1') assert((await text('.traffic-workbench')).includes('无法归因'), 'unattributed runtime bytes stay explicit and are never assigned to an exit delta');
  assert(await evaluate(`!document.querySelector('.service-matrix-panel') && !document.querySelector('.region-grid') && !document.querySelector('.exit-analysis-panel') && !document.querySelector('.ai-panel') && !document.querySelector('.split-panel') && !document.querySelector('.iphealth-panel')`), 'homepage is scoped to status, four live KPIs and cumulative traffic destinations only');
  const fontPx = async (selector) => Number(await evaluate(`parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(selector)})).fontSize)`));
  assert((await fontPx('.ledger-card-head > b')) >= 14 && (await fontPx('.ledger-card > strong')) >= 24 && (await fontPx('.ledger-live')) >= 12 && (await fontPx('.hero-chips span')) >= 11, 'readable typography guard: full-width cumulative ledger uses larger labels and values');
  const layoutHeights = { traffic: await evaluate(`document.querySelector('.traffic-workbench').getBoundingClientRect().height`), hero: await evaluate(`document.querySelector('.hero-v2').getBoundingClientRect().height`), donut: await evaluate(`document.querySelector('.ledger-only .donut').getBoundingClientRect().width`) };
  assert(layoutHeights.traffic <= (process.env.EXPECT_MANY === '1' ? 1200 : 720) && layoutHeights.hero <= 155 && layoutHeights.donut >= 150, `combined traffic + connection deck stays in one large panel (dense mode grows for every endpoint) while donut and ledger keep room (${JSON.stringify(layoutHeights)})`);
  if (process.env.EXPECT_UNASSIGNED === '1') {
    assert((await text('.ledger-reconcile')).includes('累计构成') && (await text('.ledger-reconcile')).includes('未归属'), 'runtime cumulative stays authoritative and unattributed bytes are shown as an explicit bucket');
    assert((await evaluate(`Array.from(document.querySelectorAll('.ledger-card-head > b')).some(el => el.textContent.includes('未归属'))`)) && (await text('.traffic-workbench')).includes('无法归因'), 'unattributed bucket is visible in donut legend and ledger without being guessed as a node');
  } else assert(await evaluate(`!document.querySelector('.ledger-reconcile')`), 'redundant reconciliation-success banner is hidden when routed ledger and runtime cumulative agree');
  const wheelWorks = await evaluate(`(() => { const el = document.querySelector('.ledger-shelf'); el.style.maxWidth = '380px'; const before = el.scrollLeft; el.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, bubbles: true, cancelable: true })); const after = el.scrollLeft; el.scrollLeft = 0; el.style.removeProperty('max-width'); return after > before })()`);
  assert(wheelWorks, 'cumulative outbound shelf scrolls horizontally with mouse wheel when exits overflow');
  await until('combined traffic deck draws measured connection curves', async () => {
    const state = await evaluate(`({ canvas: !!document.querySelector('.traffic-workbench .live-flow-zone .flow-canvas'), nodes: document.querySelectorAll('.traffic-workbench .live-flow-zone .flow-node').length, paths: document.querySelectorAll('.traffic-workbench .live-flow-zone .flow-wire-layer path').length })`);
    return state.canvas && state.nodes === (process.env.EXPECT_MANY === '1' ? 19 : 4) && (process.env.EXPECT_MANY === '1' ? state.paths >= 6 : state.paths === 6);
  }, 12000);
  const deck = await evaluate(`(() => { const panel = document.querySelector('.traffic-workbench'); const ledger = panel.querySelector('.ledger-zone'); const flow = panel.querySelector('.live-flow-zone'); const canvas = flow.querySelector('.flow-canvas'); const svg = flow.querySelector('.flow-wire-layer'); const source = [...flow.querySelectorAll('.source-column .flow-node')]; const exits = [...flow.querySelectorAll('.exit-column .flow-node')]; const boxes = [...flow.querySelectorAll('.flow-node')]; const ribbons = [...flow.querySelectorAll('.flow-ribbons path')]; const pulses = [...flow.querySelectorAll('.flow-pulses path')]; const rect = (el) => el.getBoundingClientRect(); return { panels: document.querySelectorAll('.traffic-workbench').length, ledgers: panel.querySelectorAll('.ledger-zone').length, flows: panel.querySelectorAll('.live-flow-zone').length, modules: document.querySelectorAll('.overview-modules, .ov-module').length, ledgerBottom: Math.round(rect(ledger).bottom), flowTop: Math.round(rect(flow).top), flowWidth: Math.round(rect(flow).width), canvasWidth: Math.round(rect(canvas).width), svgWidth: Math.round(rect(svg).width), nodes: boxes.length, routeColumns: flow.querySelectorAll('.route-column, .route-node').length, sources: source.map(el => el.querySelector('b').textContent.trim()), exits: exits.map(el => el.querySelector('b').textContent.trim()), exitNotes: Object.fromEntries(exits.map(el => [el.querySelector('b').textContent.trim(), el.querySelector('small').textContent.trim()])), sourceWidth: Math.round(rect(source[0]).width), exitWidth: Math.round(rect(exits[0]).width), bridgeGap: Math.round(Math.min(...exits.map(el => rect(el).left)) - Math.max(...source.map(el => rect(el).right))), dense: canvas.classList.contains('dense'), cardHeight: Math.round(rect(boxes[0]).height), scrollOverflow: getComputedStyle(flow.querySelector('.flow-scroll')).overflowY, scrollHeight: flow.querySelector('.flow-scroll').scrollHeight, scrollClient: flow.querySelector('.flow-scroll').clientHeight, ribbons: ribbons.length, pulses: pulses.length, curves: ribbons.every(p => /^M .+ C .+/.test(p.getAttribute('d') || '')), thickest: Math.max(...ribbons.map(p => parseFloat(p.getAttribute('stroke-width') || '0'))), thinFont: parseFloat(getComputedStyle(boxes[0].querySelector('b')).fontSize), animation: getComputedStyle(pulses[0]).animationName, ordered: Math.max(...source.map(el => rect(el).right)) < Math.min(...exits.map(el => rect(el).left)), inside: boxes.every(el => rect(el).left >= rect(panel).left && rect(el).right <= rect(panel).right) } })()`);
  assert(deck.panels === 1 && deck.ledgers === 1 && deck.flows === 1 && deck.modules === 0 && deck.flowTop >= deck.ledgerBottom - 1, `traffic destinations and live connection curves share one large panel; the four removed modules are absent (${JSON.stringify({ panels: deck.panels, ledgers: deck.ledgers, flows: deck.flows, modules: deck.modules })})`);
  assert(deck.flowWidth > 1000 && Math.abs(deck.canvasWidth - deck.svgWidth) <= 2, `streamline layer spans the full-width lower deck and matches the measured canvas (${JSON.stringify({ flowWidth: deck.flowWidth, canvasWidth: deck.canvasWidth, svgWidth: deck.svgWidth })})`);
  assert(deck.sourceWidth <= 270 && deck.exitWidth <= 290 && deck.bridgeGap >= (process.env.EXPECT_MANY === '1' ? 450 : 380), `node cards stay compact while the majority of the width is reserved for long readable curves (${JSON.stringify({ sourceWidth: deck.sourceWidth, exitWidth: deck.exitWidth, bridgeGap: deck.bridgeGap })})`);
  assert(deck.routeColumns === 0 && deck.exits.length === (process.env.EXPECT_MANY === '1' ? 8 : 2) && deck.exitNotes['HK 01'] === '策略 · Proxy' && deck.exitNotes['直连'] === '出口', `curves use two columns source → final exit; policy column is merged and only annotated when policy differs from exit (${JSON.stringify({ routeColumns: deck.routeColumns, exits: deck.exits, notes: deck.exitNotes })})`);
  assert(deck.ordered && deck.inside && deck.curves && deck.pulses === deck.ribbons && deck.thickest >= 5, `ribbons are measured cubic Bezier curves from sources directly to exits, fully contained in the panel (${JSON.stringify({ ordered: deck.ordered, inside: deck.inside, ribbons: deck.ribbons, thickest: deck.thickest, curves: deck.curves })})`);
  assert(deck.animation.includes('flowPulse') && deck.thinFont >= 14.5 && deck.cardHeight >= 58, `flow ribbons animate and busy-router nodes keep full 14.5px labels / 58px cards instead of shrinking (${JSON.stringify({ dense: deck.dense, font: deck.thinFont, cardHeight: deck.cardHeight, animation: deck.animation })})`);
  if (process.env.EXPECT_MANY === '1') {
    assert(deck.scrollOverflow === 'auto' && deck.scrollHeight > deck.scrollClient + 80, `overflowing curves scroll vertically inside their own viewport instead of being squeezed into the screen (${JSON.stringify({ scrollHeight: deck.scrollHeight, client: deck.scrollClient, overflow: deck.scrollOverflow })})`);
    assert(await visible('.flow-scroll-hint') && (await text('.flow-scroll-hint')).includes('滚轮上下滑动查看全部'), 'overflowing curve viewport shows a visible mouse-wheel scroll affordance');
    await evaluate(`document.querySelector('.flow-scroll').scrollIntoView({ block: 'center' })`); await sleep(350);
    const scrollBox = await evaluate(`(() => { const el = document.querySelector('.flow-scroll'); const r = el.getBoundingClientRect(); el.scrollTop = 0; return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), before: el.scrollTop } })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: scrollBox.x, y: scrollBox.y, deltaX: 0, deltaY: 240 }); await sleep(500);
    const wheeledTop = await evaluate(`document.querySelector('.flow-scroll').scrollTop`);
    assert(wheeledTop > 100, `real mouse wheel input scrolls the active-connection viewport to lower sources (${JSON.stringify({ before: scrollBox.before, after: wheeledTop })})`);
    await evaluate(`(() => { document.querySelector('.flow-scroll').scrollTop = 0; window.scrollTo(0, 0) })()`); await sleep(200);
  } else {
    assert(deck.scrollOverflow === 'auto' && deck.scrollHeight <= deck.scrollClient + 1, `small connection sets fit without a scrollbar (${JSON.stringify({ scrollHeight: deck.scrollHeight, client: deck.scrollClient })})`);
    assert(!(await visible('.flow-scroll-hint')), 'small connection sets do not show an unnecessary scroll hint');
  }
  assert((process.env.EXPECT_MANY === '1' ? deck.dense && deck.sources.length === 11 && deck.exits.length === 8 : deck.sources.join(',') === '192.168.100.139,ssh' && deck.exits.join(',') === 'HK 01,直连'), `all distinct sources and final exits render without truncation (${JSON.stringify({ sources: deck.sources, exits: deck.exits, dense: deck.dense })})`);
  await screenshot('01-overview-light.png');
  await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`); await sleep(350); await screenshot('02-overview-bottom-light.png'); await evaluate(`window.scrollTo(0, 0)`);

  await evaluate(`document.querySelector('.rail-item[data-nav="proxies"]').click()`);
  await until('proxy rule rows loaded', async () => (await evaluate(`document.querySelectorAll('.proxy-rule-list .group-v2').length`)) === 2);
  await until('latency badges available', async () => (await text('.proxy-rule-list')).includes('129 ms'), 8000);
  const ruleRows = await evaluate(`(() => { const list = document.querySelector('.proxy-rule-list'); const rows = Array.from(list.querySelectorAll('.group-v2')); const r = rows.map(el => el.getBoundingClientRect()); return { direction: getComputedStyle(list).flexDirection, count: rows.length, widths: r.map(x => Math.round(x.width)), heights: r.map(x => Math.round(x.height)), stacked: r[1].top >= r[0].bottom, expanded: rows.filter(el => el.querySelector('.member-row')).length, dots: list.querySelectorAll('.group-dots').length, titleFont: parseFloat(getComputedStyle(rows[0].querySelector('.group-title-line h2')).fontSize), exitFont: parseFloat(getComputedStyle(rows[0].querySelector('.current-exit-chip b')).fontSize), latencyFont: parseFloat(getComputedStyle(rows[0].querySelector('.current-lat b')).fontSize) } })()`);
  assert(ruleRows.direction === 'column' && ruleRows.count === 2 && ruleRows.widths.every(w => w > 1000) && ruleRows.stacked && ruleRows.heights.every(h => h >= 60 && h <= 90) && ruleRows.expanded === 0 && ruleRows.dots === 0, `proxy groups form one readable rule per full-width row; all start collapsed without dot clutter (${JSON.stringify(ruleRows)})`);
  assert((await text('.group-v2:nth-child(1) .group-current-line')).includes('Proxy') === false && (await text('.group-v2:nth-child(1) .group-current-line')).includes('HK 01') && (await text('.group-v2:nth-child(1) .group-current-line')).includes('38 ms') && (await text('.group-v2:nth-child(2) .group-current-line')).includes('SG 01') && (await text('.group-v2:nth-child(2) .group-current-line')).includes('129 ms'), 'each rule row clearly states its current exit and measured latency');
  assert(ruleRows.titleFont >= 16.5 && ruleRows.exitFont >= 13 && ruleRows.latencyFont >= 16, `rule-row typography is larger: group name, exit name and latency are readable at a glance (${JSON.stringify({ title: ruleRows.titleFont, exit: ruleRows.exitFont, latency: ruleRows.latencyFont })})`);
  await until('configured Honk group icon renders', async () => (await evaluate(`document.querySelectorAll('.group-v2 .group-glyph img').length`)) === 1 && (await evaluate(`Array.from(document.querySelectorAll('.group-v2 .group-glyph img')).every(i => i.complete && i.naturalWidth > 0)`)), 8000);
  assert(await evaluate(`!!document.querySelectorAll('.group-v2')[1]?.querySelector('.group-glyph svg')`), 'group without a configured icon falls back to a policy-specific vector icon');
  await sleep(250); await screenshot('03-proxies-light.png');
  await evaluate(`document.querySelectorAll('.group-v2')[0].querySelector('.group-expand').click()`); await until('rule row expands readable members on demand', async () => (await evaluate(`document.querySelectorAll('.group-v2')[0].querySelectorAll('.member-card').length`)) === 3 && (await evaluate(`document.querySelectorAll('.group-v2')[1].querySelectorAll('.member-card').length`)) === 0, 3000);
  assert(JSON.stringify(await evaluate(`Array.from(document.querySelectorAll('.group-v2')[0].querySelectorAll('.member-row .member-label')).map((el) => el.textContent.trim())`)) === JSON.stringify(['HK 01','SG 01','JP 02']), 'expanded members are sorted fastest-first despite backend order');
  assert((await evaluate(`parseFloat(getComputedStyle(document.querySelector('.proxy-rule-list .member-label')).fontSize)`)) >= 13, 'expanded member names use a readable 13px label');
  await until('region flag assets load through Honk-allowed icons directory', async () => (await evaluate(`document.querySelectorAll('.group-v2 .member-flag img').length`)) === 3 && (await evaluate(`Array.from(document.querySelectorAll('.group-v2 .member-flag img')).every(i => i.complete && i.naturalWidth > 0 && i.src.includes('/icons/flags/'))`)), 8000);
  await sleep(250); await screenshot('03c-proxy-expanded-light.png');
  await evaluate(`document.querySelectorAll('.group-v2')[0].querySelector('.group-expand').click()`); await until('rule row collapses again', async () => (await evaluate(`document.querySelectorAll('.group-v2')[0].querySelectorAll('.member-card').length`)) === 0, 3000);
  await evaluate(`document.querySelector('.proxies-tools .segmented button:nth-child(2)').click()`); await until('node identity cards load flags', async () => (await evaluate(`document.querySelectorAll('.node-v2-card .node-flag img').length`)) === 3 && (await evaluate(`Array.from(document.querySelectorAll('.node-v2-card .node-flag img')).every(i => i.complete && i.naturalWidth > 0)`)), 8000);
  assert((await text('.nodes-v2-grid')).includes('香港') && (await text('.nodes-v2-grid')).includes('VLESS') && (await text('.nodes-v2-grid')).includes('Proxy') && (await text('.nodes-v2-grid')).includes('Auto'), 'node cards show region identity, protocol icon label and policy-group membership');
  await sleep(350); await screenshot('03b-proxy-nodes-light.png');

  await evaluate(`document.querySelector('.rail-item[data-nav="connections"]').click()`);
  await until('connections table loaded', async () => (await evaluate(`document.querySelectorAll('.conn-table tbody tr').length`)) >= 3);
  await until('connection chain names loaded', async () => (await text('.conn-table')).includes('node-hk') === false);
  if (process.env.EXPECT_MANY !== '1') assert((await text('.conn-table')).includes('www.google.com') && (await text('.conn-table')).includes('Proxy → HK 01'), 'connections render domain, outbound and resolved chain');
  await evaluate(`document.querySelector('.conn-table .expand-btn').click()`); await sleep(250);
  assert(await visible('.conn-detail'), 'connection row expands into detailed evidence panel');
  await screenshot('04-connections-light.png');

  await evaluate(`document.querySelector('.rail-item[data-nav="rules"]').click()`);
  await until('routing rules loaded', async () => (await evaluate(`document.querySelectorAll('.rule-row-v2').length`)) >= 5);
  assert((await text('.rules-view')).includes('dport(443)') && (await text('.rules-view')).includes('fallback'), 'rules page renders real rule expressions and fallback');
  await sleep(250); await screenshot('05-rules-light.png');
  await evaluate(`Array.from(document.querySelectorAll('.rules-topbar .segmented button')).find(b => b.textContent.includes('路由模拟')).click()`);
  await until('route simulation returns result', () => visible('.trace-output'), 12000);
  await sleep(300); await screenshot('05b-route-trace-light.png');

  await evaluate(`document.querySelector('.rail-item[data-nav="dns"]').click()`);
  await until('DNS answer rendered', () => visible('.dns-result'), 12000);
  assert((await text('.dns-results')).includes('NOERROR') && (await text('.dns-results')).includes('142.250.72.196'), 'DNS diagnostics shows status and resolved answer');
  await sleep(250); await screenshot('06-dns-query-light.png');
  await evaluate(`document.querySelector('.dns-tabs button:nth-child(2)').click()`); await until('DNS cache table loaded', async () => (await evaluate(`document.querySelectorAll('.cache-toolbar ~ .table-scroll tbody tr, .dns-view .table-scroll tbody tr').length`)) >= 3); await sleep(250); await screenshot('06b-dns-cache-light.png');
  await evaluate(`document.querySelector('.dns-tabs button:nth-child(3)').click()`); await until('DNS log records loaded', async () => (await evaluate(`document.querySelectorAll('.dns-log-row').length`)) >= 4); await sleep(250); await screenshot('06c-dns-log-light.png');

  assert(!(await evaluate(`!!document.querySelector('[data-nav="network"]')`)), 'network/system module is removed from navigation');

  await evaluate(`document.querySelector('.rail-item[data-nav="logs"]').click()`);
  await until('SSE log lines received', async () => (await evaluate(`document.querySelectorAll('.log-line').length`)) >= 6, 12000);
  assert((await text('.log-terminal')).includes('HTTP probe completed'), 'native structured log stream renders parsed log events');
  await sleep(250); await screenshot('08-logs-light.png');

  await evaluate(`document.querySelector('.rail-item[data-nav="settings"]').click()`);
  await until('settings general loaded', () => visible('.appearance-panel'));
  assert((await evaluate(`document.querySelectorAll('.theme-card').length`)) === 3, 'settings offers system, light and dark appearance modes');
  assert(!(await evaluate(`!!document.querySelector('.adapter-settings-card')`)), 'adapter settings are removed together with the network module');
  assert((await evaluate(`document.querySelectorAll('.palette-choice').length`)) === 8, 'settings offers Minimal Cloud plus seven official doona-inspired palette families');
  assert((await evaluate(`document.documentElement.dataset.palette`)) === 'cloud', 'fresh sessions default to the Minimal Cloud palette');
  assert(await evaluate(`document.querySelector('.palette-choice[data-palette="cloud"] b').textContent.includes('默认')`), 'Minimal Cloud is explicitly marked as the default choice');
  const modePreviews = await evaluate(`(() => { const out = {}; for (const mode of ['system','light','dark']) { const el = document.querySelector('.theme-preview.' + mode); out[mode] = { bg: getComputedStyle(el).backgroundColor, img: getComputedStyle(el).backgroundImage, children: Array.from(el.children).map(i => getComputedStyle(i).backgroundImage === 'none' ? getComputedStyle(i).backgroundColor : getComputedStyle(i).backgroundImage) }; } return out })()`);
  assert(modePreviews.light.bg === 'rgb(237, 243, 251)' && modePreviews.dark.bg === 'rgb(12, 19, 32)' && modePreviews.system.img.includes('linear-gradient') && modePreviews.light.children.every(Boolean) && modePreviews.dark.children.every(Boolean), `appearance previews render distinct light/dark/system miniatures instead of blank boxes (${JSON.stringify(modePreviews)})`);
  const paletteExpect = [['cloud', '#2563eb'], ['rose-pine', '#286983'], ['catppuccin', '#1e66f5'], ['nord', '#5e81ac'], ['arco', '#165dff'], ['semi', '#0064fa'], ['antd', '#1677ff'], ['kary', '#3778b7']];
  for (let i = 0; i < paletteExpect.length; i += 1) {
    await evaluate(`document.querySelectorAll('.palette-choice')[${i}].click()`); await sleep(140);
    const applied = await evaluate(`({ id: document.documentElement.dataset.palette, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase() })`);
    assert(applied.id === paletteExpect[i][0] && applied.accent === paletteExpect[i][1], `palette ${paletteExpect[i][0]} applies its own official accent (${JSON.stringify(applied)})`);
    if (applied.id === 'nord') await screenshot('09p-settings-nord-light.png');
    if (applied.id === 'catppuccin') await screenshot('09q-settings-catppuccin-light.png');
    if (applied.id === 'cloud') {
      const cloudTokens = await evaluate(`(() => { const cs = getComputedStyle(document.documentElement); return { accent: cs.getPropertyValue('--accent').trim().toLowerCase(), teal: cs.getPropertyValue('--chart-5').trim().toLowerCase(), bg: cs.getPropertyValue('--bg').trim().toLowerCase(), muted: cs.getPropertyValue('--muted').trim().toLowerCase() } })()`);
      assert(cloudTokens.accent === '#2563eb' && cloudTokens.teal === '#0d9488' && cloudTokens.bg === '#f5f7fa' && cloudTokens.muted === '#64748b', `Minimal Cloud applies crisp slate/blue tokens without indigo chart accent (${JSON.stringify(cloudTokens)})`);
    }
  }
  await evaluate(`document.querySelectorAll('.palette-choice')[0].click()`); await sleep(140);
  await sleep(250); await screenshot('09-settings-general-light.png');
  await evaluate(`Array.from(document.querySelectorAll('.settings-tabs button')).find(b => b.textContent.includes('订阅管理')).click()`);
  await until('providers loaded', async () => (await text('.providers-panel')).includes('airport'));
  await sleep(250); await screenshot('09b-settings-providers-light.png');
  await evaluate(`Array.from(document.querySelectorAll('.settings-tabs button')).find(b => b.textContent.includes('配置编辑')).click()`);
  await until('config editor loaded', async () => (await evaluate(`document.querySelector('.config-code')?.value.length`)) > 20);
  await sleep(250); await screenshot('09c-settings-config-light.png');

  // Dark theme via the topbar cycle: system -> light -> dark.
  await evaluate(`document.querySelector('#theme-toggle').click()`); await sleep(100); await evaluate(`document.querySelector('#theme-toggle').click()`);
  await until('dark theme applied', async () => (await evaluate(`document.documentElement.dataset.theme`)) === 'dark');
  await evaluate(`document.querySelector('.rail-item[data-nav="overview"]').click()`);
  await until('dark combined traffic deck rendered', async () => (await text('.hero-title-row h2')) === '运行中' && (await evaluate(`document.querySelectorAll('.traffic-workbench .flow-node').length`)) === (process.env.EXPECT_MANY === '1' ? 19 : 4) && (await evaluate(`document.querySelectorAll('.traffic-workbench .flow-ribbons path').length`)) >= (process.env.EXPECT_MANY === '1' ? 6 : 3), 12000);
  await clearToasts(); await sleep(500); await screenshot('10-overview-dark.png');
  await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`); await sleep(350); await screenshot('10c-overview-flow-dark.png'); await evaluate(`window.scrollTo(0, 0)`);
  await evaluate(`document.querySelector('.rail-item[data-nav="proxies"]').click()`); await until('dark proxies rendered', async () => (await evaluate(`document.querySelectorAll('.group-v2').length`)) === 2); await sleep(350); await screenshot('11-proxies-dark.png');

  // Mobile layout in light mode.
  await evaluate(`document.querySelector('.rail-item[data-nav="settings"]').click()`); await sleep(250);
  await evaluate(`document.querySelector('.palette-choice[data-palette="nord"]').click()`); await sleep(180);
  const darkNord = await evaluate(`({ id: document.documentElement.dataset.palette, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(), bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase() })`);
  assert(darkNord.id === 'nord' && darkNord.accent === '#81a1c1' && darkNord.bg === '#2e3440', `dark Nord palette applies official dark tokens (${JSON.stringify(darkNord)})`);
  await evaluate(`location.hash = '#/overview'`); await until('dark Nord overview rendered', async () => (await text('.hero-title-row h2')) === '运行中'); await sleep(400); await screenshot('10b-overview-nord-dark.png');
  await evaluate(`document.querySelector('.rail-item[data-nav="settings"]').click()`); await until('settings reopened for light restore', () => visible('.appearance-panel')); await sleep(150);
  await evaluate(`document.querySelectorAll('.palette-choice')[0].click()`); await sleep(150);
  await evaluate(`Array.from(document.querySelectorAll('.theme-card')).find(b => b.textContent.includes('浅色')).click()`); await until('light restored', async () => (await evaluate(`document.documentElement.dataset.theme`)) === 'light');
  await setViewport(390, 844);
  await evaluate(`location.hash = '#/overview'`); await until('mobile overview rendered', async () => (await text('.hero-title-row h2')) === '运行中'); await sleep(450);
  assert(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'mobile overview has no horizontal page overflow');
  const mobileShelf = await evaluate(`(() => { const el = document.querySelector('.ledger-shelf'); return { left: el.scrollLeft, x: Math.round(el.getBoundingClientRect().left), width: el.clientWidth, total: el.scrollWidth, active: document.activeElement?.className || '' } })()`);
  assert(mobileShelf.left === 0 && mobileShelf.x >= 0 && mobileShelf.width <= mobileShelf.total, `mobile overview opens with the cumulative shelf contained and aligned to its first outbound card (${JSON.stringify(mobileShelf)})`);
  assert(await visible('.mobile-dock'), 'mobile shows bottom navigation dock');
  await screenshot('13-mobile-overview.png');
  await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`); await sleep(350);
  const mobileShelfBottom = await evaluate(`(() => { const el = document.querySelector('.ledger-shelf'); return { left: el.scrollLeft, width: el.clientWidth, total: el.scrollWidth } })()`);
  assert(mobileShelfBottom.left === 0, `vertical scrolling keeps the mobile cumulative shelf anchored at its first card (${JSON.stringify(mobileShelfBottom)})`);
  await screenshot('13b-mobile-overview-flow.png'); await evaluate(`window.scrollTo(0, 0)`);
  await evaluate(`document.querySelector('.dock-item[data-nav="proxies"]').click()`); await until('mobile proxies rendered', async () => (await evaluate(`document.querySelectorAll('.group-v2').length`)) === 2); await sleep(350);
  assert(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'mobile proxies fit without page overflow');
  await screenshot('14-mobile-proxies.png');
  await evaluate(`document.querySelector('.dock-item[data-nav="settings"]').click()`); await until('mobile settings rendered', () => visible('.appearance-panel')); await sleep(300); await screenshot('15-mobile-settings.png');

  assert(pageErrors.length === 0, `no uncaught page errors (${pageErrors.join('; ')})`);
  console.log(JSON.stringify({ ok: true, assertions: assertions.length, screenshots: (await fs.readdir(shotDir)).filter((f) => f.endsWith('.png')), pageErrors }));

} finally {
  try { if (socket && socket.readyState === WebSocket.OPEN) { socket.close(); } } catch (_) { /* ignore */ }
  try { chrome.kill(); } catch (_) { /* ignore */ }
  await sleep(250);
  try { await fs.rm(profile, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}
