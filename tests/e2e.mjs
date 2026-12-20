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
  assert((await evaluate(`document.querySelectorAll('.kpi-card').length`)) === 4, 'overview uses four prioritized KPI tiles instead of eight equal cards');
  assert((await text('.hero-chips')).includes('已运行'), 'hero shows meaningful runtime information');
  await until('live flow map rendered from active connections', async () => (await text('.flow-map'))?.includes('Proxy') && (await text('.flow-map'))?.includes('HK 01'), 10000);
  assert((await text('.hero-chips')).includes('节点健康 2/3'), 'node health is compacted into a single status chip instead of a large overview panel');
  await until('unified cumulative destination ledger rendered', async () => (await text('.traffic-workbench')).includes('累计流量') && (await text('.traffic-workbench')).includes('GB'), 10000);
  assert((await text('.ledger-list')).includes('Proxy') && (await text('.ledger-list')).includes('直连') && !(await text('.ledger-list')).includes('HK 01'), 'cumulative shares use routed group/builtin rows and exclude duplicate per-node rows, matching official Honk semantics');
  assert(await evaluate(`!document.querySelector('.traffic-panel') && !document.querySelector('.resource-panel') && !document.querySelector('.health-panel')`), 'meaningless total traffic trend and oversized health panel are gone');
  await until('per-outbound five-second deltas visible inside cumulative composition', async () => (await text('.ledger-list')).includes('近 5 秒') && (await evaluate(`document.querySelectorAll('.ledger-row.changed').length`)) > 0 && (await text('.ledger-live')).includes('近 5 秒有新增'), 9000);
  assert((await text('.ledger-live')).includes('刷新于') && (await evaluate(`!!document.querySelector('.ledger-visual') && !!document.querySelector('.flow-map') && !document.querySelector('.ledger-table-wrap')`)), 'balanced traffic workbench keeps cumulative details left, live paths right and removes the duplicate full-width table');
  assert(await evaluate(`!document.querySelector('.traffic-head .sub') && !document.querySelector('.traffic-workbench .zone-title small') && !document.querySelector('.flow-legend em')`), 'traffic workbench carries data labels and live values only, without design-explanation paragraphs');
  if (process.env.EXPECT_UNASSIGNED === '1') assert((await text('.traffic-workbench')).includes('无法归因'), 'unattributed runtime bytes stay explicit and are never assigned to an exit delta');
  assert(await evaluate(`!document.querySelector('.exit-analysis-panel') && !document.querySelector('.ai-panel') && !document.querySelector('.split-panel')`), 'duplicated exit analysis and AI-only precheck are removed from the overview');
  await until('common service routing matrix finished', async () => (await evaluate(`document.querySelectorAll('.service-card.state-ok').length`)) === 15, 15000);
  assert((await text('.service-card')).includes('ChatGPT') && (await text('.service-card')).includes('Proxy') && (await text('.service-card')).includes('HK 01') && (await text('.service-card')).includes('38 ms'), 'common services resolve offline routing policy to current exit and its real measured latency');
  assert((await evaluate(`document.querySelectorAll('.service-cats button').length`)) === 6 && (await text('.service-card.active')).includes('Google'), 'service matrix covers categories and marks services with real active connections');
  await evaluate(`Array.from(document.querySelectorAll('.service-cats button')).find(b => b.textContent.trim().startsWith('AI')).click()`);
  await until('AI category filter narrows matrix', async () => (await evaluate(`document.querySelectorAll('.service-card').length`)) === 3, 3000);
  assert((await text('.service-grid')).includes('ChatGPT') && (await text('.service-grid')).includes('Claude') && (await text('.service-grid')).includes('Gemini'), 'common services can be filtered by category');
  await evaluate(`Array.from(document.querySelectorAll('.service-cats button')).find(b => b.textContent.trim().startsWith('全部')).click()`);
  await until('all common services restored', async () => (await evaluate(`document.querySelectorAll('.service-card').length`)) === 15, 3000);
  assert((await text('.service-disclaimer')).includes('不是应用服务器延迟或解锁结果') && !(await evaluate(`!!document.querySelector('.service-head .sub')`)), 'service matrix keeps one concise caveat and no explanatory subtitle');
  const fontPx = async (selector) => Number(await evaluate(`parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(selector)})).fontSize)`));
  assert((await fontPx('.ledger-row .out-name')) >= 12 && (await fontPx('.ledger-reconcile span')) >= 11 && (await fontPx('.flow-node-label')) >= 15 && (await fontPx('.service-name b')) >= 14 && (await fontPx('.service-policy .outbound-badge')) >= 11 && (await fontPx('.service-lat strong')) >= 18 && (await fontPx('.hero-chips span')) >= 11, 'readable typography guard: body labels and key figures use the larger compact-overview scale');
  assert((await evaluate(`document.querySelector('.service-card').getBoundingClientRect().height`)) <= 150 && (await evaluate(`document.querySelector('.traffic-workbench').getBoundingClientRect().height`)) <= 440 && (await evaluate(`document.querySelector('.hero-v2').getBoundingClientRect().height`)) <= 155, 'readable typography guard: larger text stays inside compact cards and status band');
  if (process.env.EXPECT_UNASSIGNED === '1') {
    assert((await text('.ledger-reconcile')).includes('累计构成') && (await text('.ledger-reconcile')).includes('未归属'), 'runtime cumulative stays authoritative and unattributed bytes are shown as an explicit bucket');
    assert((await evaluate(`Array.from(document.querySelectorAll('.ledger-row .out-name')).some(el => el.textContent.includes('未归属'))`)) && (await text('.traffic-workbench')).includes('无法归因'), 'unattributed bucket is visible in donut legend and ledger without being guessed as a node');
  } else assert((await text('.ledger-reconcile')).includes('对账一致'), 'outbound ledger total reconciles with cumulative runtime traffic within sampling tolerance');
  await screenshot('01-overview-light.png');
  await evaluate(`window.scrollTo(0, 520)`); await sleep(350); await screenshot('02-overview-insights-light.png'); await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`); await sleep(350); await screenshot('02b-overview-bottom-light.png'); await evaluate(`window.scrollTo(0, 0)`);
  assert(!(await visible('.ipmodal-card')) && !(await visible('.iphealth-result')), 'secondary third-party IP check is absent from the page flow until explicitly opened');
  await evaluate(`Array.from(document.querySelectorAll('.service-head-actions button')).find(b => b.textContent.includes('IP 纯净度体检')).click()`);
  await until('IP health opens as an on-demand modal', () => visible('.ipmodal-card'), 3000);
  await evaluate(`document.querySelector('.iphealth-panel .btn-primary').click()`);
  await until('manual third-party IP report returned', async () => (await visible('.iphealth-result')) || (await visible('.iphealth-error')), 40000);
  assert(await visible('.iphealth-result'), `ipnet.coffee free API returns a real report (${await text('.iphealth-panel')})`);
  assert(/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(await text('.ip-score-card')) && (await evaluate(`document.querySelectorAll('.scenario-item').length`)) === 5, 'IP report shows caller public IP, purity score and five common platform risk signals');
  assert((await text('.ip-caveat')).includes('不是账号登录、网页实测') && (await text('.iphealth-foot')).includes('不是逐个 Honk 节点'), 'IP report clearly distinguishes third-party risk signals from real unlock testing and node-specific exits');
  await sleep(250); await screenshot('02c-overview-iphealth-light.png'); await evaluate(`document.querySelector('.ipmodal-close').click()`); await until('IP health modal closes', async () => !(await visible('.ipmodal-card')), 3000); await evaluate(`window.scrollTo(0, 0)`);

  await evaluate(`document.querySelector('.rail-item[data-nav="proxies"]').click()`);
  await until('proxy groups loaded', async () => (await evaluate(`document.querySelectorAll('.group-v2').length`)) === 2);
  await until('latency badges available', async () => (await text('.proxy-groups')).includes('129 ms'), 8000);
  assert(JSON.stringify(await evaluate(`Array.from(document.querySelector('.group-v2 .member-row').querySelectorAll('.member-label')).map((el) => el.textContent.trim())`)) === JSON.stringify(['HK 01','SG 01','JP 02']), 'proxy members are sorted fastest-first despite backend order');
  assert((await text('.group-v2 .route-spotlight'))?.includes('HK 01') && (await evaluate(`Array.from(document.querySelectorAll('.group-v2')).every(g => g.querySelectorAll('.member-card').length === 3)`)), 'policy groups render a current-exit spotlight and candidate path cards');
  await until('region flag assets load in proxy decks', async () => (await evaluate(`document.querySelectorAll('.group-v2 .member-flag img').length`)) === 6 && (await evaluate(`Array.from(document.querySelectorAll('.group-v2 .member-flag img')).every(i => i.complete && i.naturalWidth > 0)`)), 8000);
  await until('configured Honk group icon renders', async () => (await evaluate(`document.querySelectorAll('.group-v2 .group-glyph img').length`)) === 1 && (await evaluate(`Array.from(document.querySelectorAll('.group-v2 .group-glyph img')).every(i => i.complete && i.naturalWidth > 0)`)), 8000);
  assert(await evaluate(`!!document.querySelectorAll('.group-v2')[1]?.querySelector('.group-glyph svg')`), 'group without a configured icon falls back to a policy-specific vector icon');
  await sleep(250); await screenshot('03-proxies-light.png');
  await evaluate(`document.querySelector('.proxies-tools .segmented button:nth-child(2)').click()`); await until('node identity cards load flags', async () => (await evaluate(`document.querySelectorAll('.node-v2-card .node-flag img').length`)) === 3 && (await evaluate(`Array.from(document.querySelectorAll('.node-v2-card .node-flag img')).every(i => i.complete && i.naturalWidth > 0)`)), 8000);
  assert((await text('.nodes-v2-grid')).includes('香港') && (await text('.nodes-v2-grid')).includes('VLESS') && (await text('.nodes-v2-grid')).includes('Proxy') && (await text('.nodes-v2-grid')).includes('Auto'), 'node cards show region identity, protocol icon label and policy-group membership');
  await sleep(350); await screenshot('03b-proxy-nodes-light.png');

  await evaluate(`document.querySelector('.rail-item[data-nav="connections"]').click()`);
  await until('connections table loaded', async () => (await evaluate(`document.querySelectorAll('.conn-table tbody tr').length`)) >= 3);
  await until('connection chain names loaded', async () => (await text('.conn-table')).includes('node-hk') === false);
  assert((await text('.conn-table')).includes('www.google.com') && (await text('.conn-table')).includes('Proxy → HK 01'), 'connections render domain, outbound and resolved chain');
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
  assert((await evaluate(`document.querySelectorAll('.palette-choice').length`)) === 7, 'settings offers seven official doona-inspired palette families');
  const paletteExpect = [['rose-pine', '#286983'], ['catppuccin', '#1e66f5'], ['nord', '#5e81ac'], ['arco', '#165dff'], ['semi', '#0064fa'], ['antd', '#1677ff'], ['kary', '#3778b7']];
  for (let i = 0; i < paletteExpect.length; i += 1) {
    await evaluate(`document.querySelectorAll('.palette-choice')[${i}].click()`); await sleep(140);
    const applied = await evaluate(`({ id: document.documentElement.dataset.palette, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase() })`);
    assert(applied.id === paletteExpect[i][0] && applied.accent === paletteExpect[i][1], `palette ${paletteExpect[i][0]} applies its own official accent (${JSON.stringify(applied)})`);
    if (applied.id === 'nord') await screenshot('09p-settings-nord-light.png');
    if (applied.id === 'catppuccin') await screenshot('09q-settings-catppuccin-light.png');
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
  await until('dark overview rendered', async () => (await text('.hero-title-row h2')) === '运行中');
  await clearToasts(); await sleep(500); await screenshot('10-overview-dark.png');
  await evaluate(`document.querySelector('.rail-item[data-nav="proxies"]').click()`); await until('dark proxies rendered', async () => (await evaluate(`document.querySelectorAll('.group-v2').length`)) === 2); await sleep(350); await screenshot('11-proxies-dark.png');

  // Mobile layout in light mode.
  await evaluate(`document.querySelector('.rail-item[data-nav="settings"]').click()`); await sleep(250);
  await evaluate(`document.querySelectorAll('.palette-choice')[2].click()`); await sleep(180);
  const darkNord = await evaluate(`({ id: document.documentElement.dataset.palette, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(), bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase() })`);
  assert(darkNord.id === 'nord' && darkNord.accent === '#81a1c1' && darkNord.bg === '#2e3440', `dark Nord palette applies official dark tokens (${JSON.stringify(darkNord)})`);
  await evaluate(`location.hash = '#/overview'`); await until('dark Nord overview rendered', async () => (await text('.hero-title-row h2')) === '运行中'); await sleep(400); await screenshot('10b-overview-nord-dark.png');
  await evaluate(`document.querySelector('.rail-item[data-nav="settings"]').click()`); await until('settings reopened for light restore', () => visible('.appearance-panel')); await sleep(150);
  await evaluate(`document.querySelectorAll('.palette-choice')[0].click()`); await sleep(150);
  await evaluate(`Array.from(document.querySelectorAll('.theme-card')).find(b => b.textContent.includes('浅色')).click()`); await until('light restored', async () => (await evaluate(`document.documentElement.dataset.theme`)) === 'light');
  await setViewport(390, 844);
  await evaluate(`location.hash = '#/overview'`); await until('mobile overview rendered', async () => (await text('.hero-title-row h2')) === '运行中'); await sleep(450);
  assert(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'mobile overview has no horizontal page overflow');
  assert(await visible('.mobile-dock'), 'mobile shows bottom navigation dock');
  await screenshot('13-mobile-overview.png');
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
