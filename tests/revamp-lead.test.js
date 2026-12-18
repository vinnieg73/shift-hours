// Checks for the places where two parts of the 2026-12-18 revamp meet: the tab title (running hours and view names),
// a hidden tab that is on the clock (it ticks for the title but never saves), Enter in the timecard, and one 44px key
// size on phones.
// usage: node tests/revamp-lead.test.js <base> <w> <h> <mobile 0/1> <scheme>
process.env.TZ = 'America/New_York'; // the dates below are wall-clock times there, like the browser's timezoneId
const { chromium } = require('playwright');
const [base = 'http://127.0.0.1:8832/', w = '402', h = '874', mobile = '1', scheme = 'light'] = process.argv.slice(2);
const R = []; const ok = (n, c, i) => R.push((c ? 'PASS ' : 'FAIL ') + n + (i !== undefined ? '  [' + i + ']' : ''));
const HK = 'shift-hours-v1';
const blank = () => ({ s: { v: '', ap: 'am' }, e: { v: '', ap: 'pm' }, brk: '', adj: 0 });
const br = () => ({ min: '', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } });
const hours = (o = {}) => Object.assign({ fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '', ap: 'am' }, end: { v: '', ap: 'pm' }, liveAt: 0, live: false, outAt: 0, br: [br(), br(), br()], week: Array.from({ length: 7 }, blank) }, o);

(async () => {
  const b = await chromium.launch();
  const mkCtx = async (seed, o = {}) => {
    const ctx = await b.newContext({ viewport: { width: o.w || +w, height: +h }, isMobile: mobile === '1', hasTouch: mobile === '1', colorScheme: scheme, serviceWorkers: 'block', timezoneId: 'America/New_York' });
    await ctx.route('**/beacon.min.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    if (seed) await ctx.addInitScript(S => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); if (!localStorage.getItem('lead-seeded')) { localStorage.clear(); localStorage.setItem('lead-seeded', '1'); Object.entries(S).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); } } }, seed);
    return ctx;
  };
  const mkPage = async (ctx, o = {}) => {
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console ' + m.text()); });
    if (o.clock) await p.clock.install({ time: o.clock });
    return { p, errs };
  };
  const tap = (p, sel) => mobile === '1' ? p.tap(sel) : p.click(sel);
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), HK);
  const hide = (p, v) => p.evaluate(v => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }, v);

  // ---- 1: one tab title: the open view's name off the clock, the running hours on it, whichever view is open ----
  {
    const ctx = await mkCtx({ [HK]: hours() }), A = await mkPage(ctx, { clock: new Date('2026-12-17T08:45:00') });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#tabMo'); await A.p.waitForTimeout(50);
    ok('Months names itself in the tab', (await A.p.title()) === 'Working Hours by Month – Shift Hours', await A.p.title());
    // a render of the hours view (here: another tab's save being taken) must not put the Hours name back
    await A.p.evaluate(() => { window.__hours.S.round = 15; window.__hours.renderWeek(); document.getElementById('roundSeg').querySelector('[data-r="15"]').click(); });
    await A.p.clock.runFor(400);
    ok('and keeps that name when the hours view redraws', (await A.p.title()) === 'Working Hours by Month – Shift Hours', await A.p.title());
    await tap(A.p, '#tabHr'); await A.p.waitForTimeout(50);
    await tap(A.p, '#punch'); await A.p.waitForTimeout(50);
    ok('punched in: the tab shows the running hours', (await A.p.title()) === '0.00 hrs on the clock · Shift Hours', await A.p.title());
    await tap(A.p, '#tabPd'); await A.p.waitForTimeout(50);
    ok('and still does on Per diem', (await A.p.title()) === '0.00 hrs on the clock · Shift Hours', await A.p.title());
    await tap(A.p, '#tabHr'); await A.p.waitForTimeout(50);
    await tap(A.p, '#punch'); await A.p.waitForTimeout(50);
    ok('punched out on Hours: the plain title is back', (await A.p.title()) === 'Shift Hours Calculator', await A.p.title());
    await tap(A.p, '#punch'); await A.p.clock.runFor(400); // the punch is saved: a tab with an edit still waiting keeps its own
    await tap(A.p, '#tabPd'); await A.p.waitForTimeout(50);
    // punched out from another tab while this one shows Per diem: the view's own name comes back, not the Hours one
    await A.p.evaluate(k => { const s = JSON.parse(JSON.stringify(window.__hours.S)); s.live = false; s.outAt = Date.now(); const t = JSON.stringify(s); localStorage.setItem(k, t); window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: t, storageArea: localStorage })); }, HK);
    await A.p.waitForTimeout(50);
    ok('punched out elsewhere while on Per diem: Per diem\'s name comes back', (await A.p.title()) === 'Per Diem Rates – Shift Hours', await A.p.title());
    ok('no page errors (1)', !A.errs.length, A.errs.join(' | '));
    await ctx.close();
  }

  // ---- 2: a hidden tab on the clock ticks for its title but never saves, so it cannot undo a punch-out made elsewhere ----
  {
    const ctx = await mkCtx({ [HK]: hours() }), A = await mkPage(ctx, { clock: new Date('2026-12-17T08:45:00') });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#punch'); await A.p.clock.runFor(400);
    const s0 = await stored(A.p);
    ok('punch in is saved', s0.live === true && s0.end.v === '845', JSON.stringify(s0.end));
    await hide(A.p, true);
    await A.p.clock.runFor(90 * 60e3); await A.p.waitForTimeout(50);
    ok('hidden for 90 minutes: the title keeps time', (await A.p.title()) === '1.50 hrs on the clock · Shift Hours', await A.p.title());
    const s1 = await stored(A.p);
    ok('but nothing was written from the hidden tab', s1.end.v === '845' && s1.live === true, JSON.stringify(s1.end));
    // another tab punches out: the hidden tab takes it and stays off the clock
    await A.p.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); s.live = false; s.end = { v: '1000', ap: 'am' }; s.outAt = Date.now(); const t = JSON.stringify(s); localStorage.setItem(k, t); window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: t, storageArea: localStorage })); }, HK);
    await A.p.clock.runFor(5 * 60e3); await A.p.waitForTimeout(50);
    const s2 = await stored(A.p);
    ok('a punch-out from another tab sticks', s2.live === false && s2.end.v === '1000', JSON.stringify([s2.live, s2.end]));
    ok('and this tab is off the clock too', await A.p.evaluate(() => window.__hours.S.live === false && document.getElementById('punch').textContent === 'Punch in'));
    ok('no page errors (2)', !A.errs.length, A.errs.join(' | '));
    await ctx.close();
  }
  {
    // shown again, the hidden tab's end time is written
    const ctx = await mkCtx({ [HK]: hours() }), A = await mkPage(ctx, { clock: new Date('2026-12-17T08:45:00') });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#punch'); await A.p.clock.runFor(400);
    await hide(A.p, true); await A.p.clock.runFor(30 * 60e3); await hide(A.p, false); await A.p.clock.runFor(400);
    const s = await stored(A.p);
    ok('shown again: the end time on the clock is saved', s.live === true && s.end.v === '915', JSON.stringify(s.end));
    await ctx.close();
  }

  // ---- 3: Enter in an open timecard day selects the next box's old time, so typing replaces it ----
  {
    const wk = Array.from({ length: 7 }, blank); wk[0] = { s: { v: '700', ap: 'am' }, e: { v: '330', ap: 'pm' }, brk: '30', adj: 0 };
    const ctx = await mkCtx({ [HK]: hours({ week: wk }) }), A = await mkPage(ctx);
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#wd0'); await A.p.waitForTimeout(100);
    await A.p.focus('#w0s'); await A.p.keyboard.press('Enter'); await A.p.keyboard.type('415');
    ok('Enter then typing replaces the old Out time', (await A.p.$eval('#w0e', e => e.value)) === '415', await A.p.$eval('#w0e', e => e.value));
    await ctx.close();
  }

  // ---- 4: on a phone every key is 44px tall: no 40px keys left over ----
  if (+w <= 640) {
    const ctx = await mkCtx({ [HK]: hours({ start: { v: '900', ap: 'am' }, end: { v: '500', ap: 'pm' } }) }), A = await mkPage(ctx);
    const short = () => A.p.evaluate(() => [...document.querySelectorAll('button, summary')].filter(e => e.offsetParent && !e.classList.contains('ys') && e.getBoundingClientRect().height < 43.5).map(e => (e.id || e.className || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().height)).join(', '));
    await A.p.goto(base + '#hours'); await A.p.waitForTimeout(300);
    await tap(A.p, '#bkMove'); await A.p.waitForTimeout(900);
    ok('Hours: every key is at least 44px tall', !(await short()), await short());
    await A.p.goto(base + '#months'); await A.p.reload(); await A.p.waitForTimeout(300);
    ok('Months: every key is at least 44px tall', !(await short()), await short());
    const ys = await A.p.$eval('#moYPrev', e => { const r = e.getBoundingClientRect(), a = getComputedStyle(e, '::after'); return r.height + 2 * Math.abs(parseFloat(a.top) || 0); });
    ok('the small year arrows still take a 44px tap', ys >= 44, ys);
    await A.p.goto(base + '#perdiem'); await A.p.reload(); await A.p.waitForFunction(() => window.__perdiem && window.__perdiem.core.data, null, { timeout: 20000 });
    await A.p.fill('#pdQ', 'Denver, CO'); await A.p.waitForTimeout(400); await A.p.keyboard.press('Enter');
    await A.p.fill('#pdLeave', '2027-01-11'); await A.p.fill('#pdBack', '2027-01-13'); await A.p.waitForTimeout(300);
    ok('Per diem: every key is at least 44px tall', !(await short()), await short());
    ok('no page errors (4)', !A.errs.length, A.errs.join(' | '));
    await ctx.close();
  }

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
