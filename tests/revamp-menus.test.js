// Checks for the 2026-12-18 revamp of the timecard, the view bar, the header, Settings and Help.
// Each block has a check that fails on a481b4f (the page before the revamp).
// usage: node tests/revamp-menus.test.js <base> <w> <h> <mobile 0/1> <scheme>
process.env.TZ = 'America/New_York'; // the dates below are wall-clock times there, like the browser's timezoneId
const { chromium } = require('playwright');
const [base = 'http://127.0.0.1:8852/', w = '402', h = '874', mobile = '1', scheme = 'light'] = process.argv.slice(2);
const R = []; const ok = (n, c, i) => R.push((c ? 'PASS ' : 'FAIL ') + n + (i !== undefined ? '  [' + i + ']' : ''));
const HK = 'shift-hours-v1';
const d = (v, ap) => ({ v, ap });
const blank = () => ({ s: d('', 'am'), e: d('', 'pm'), brk: '', adj: 0 });
const br = () => ({ min: '', s: d('', 'pm'), e: d('', 'pm') });
const wk = (s, e, brk) => ({ s: d(s, 'am'), e: d(e, 'pm'), brk, adj: 0 });
const hours = (week, o = {}) => ({ fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: d('900', 'am'), end: d('500', 'pm'), liveAt: 0, live: false, outAt: 0, br: [br(), br(), br()], week: week || Array.from({ length: 7 }, blank), ...o });
// a Thursday afternoon
const NOW = new Date('2026-12-17T15:40:00');

(async () => {
  const b = await chromium.launch();
  const mk = async (seed, o = {}) => {
    const ctx = await b.newContext({ viewport: { width: o.w || +w, height: +h }, isMobile: mobile === '1', hasTouch: mobile === '1', colorScheme: scheme, serviceWorkers: 'block', timezoneId: 'America/New_York' });
    await ctx.route('**/beacon.min.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    await ctx.addInitScript(S => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); Object.entries(S).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); } }, seed || {});
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console ' + m.text()); });
    await p.clock.install({ time: o.clock || NOW });
    return { ctx, p, errs };
  };
  const T = (p, sel) => p.$eval(sel, e => e.textContent.trim());
  const A = (p, sel, a) => p.getAttribute(sel, a);
  const act = p => p.evaluate(() => document.activeElement && document.activeElement.id);
  const tap = (p, sel) => mobile === '1' ? p.tap(sel) : p.click(sel);
  const typeIn = (p, sel, v) => p.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('blur')); }, v);

  // ---- 1: a bad break in a timecard day is framed once, not a box inside a box ----
  {
    const X = await mk({ [HK]: hours([wk('700', '330', '30'), blank(), blank(), blank(), blank(), blank(), blank()]) });
    await X.p.goto(base); await X.p.waitForTimeout(200);
    await tap(X.p, '#wd0'); await X.p.fill('#w0b', 'abc'); await X.p.focus('#w0s'); await X.p.waitForTimeout(50);
    const st = await X.p.evaluate(() => { const i = document.getElementById('w0b'), wl = i.closest('.wbrk'); const cs = getComputedStyle(i); return { inner: cs.borderTopWidth + ' ' + cs.boxShadow, bad: i.classList.contains('bad') }; });
    ok('a bad break is marked', st.bad, JSON.stringify(st));
    ok('and only its well has a frame (the box inside has none)', st.inner === '0px none', st.inner);
    ok('1: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
