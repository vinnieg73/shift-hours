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
    await ctx.addInitScript(S => { try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); Object.entries(S).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); } } catch (e) {} }, seed || {}); // about:blank has no storage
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

  // ---- 2: Hours | Per diem | Months is a tab list: one tab stop, arrow keys, Home and End ----
  {
    const X = await mk({ [HK]: hours() });
    await X.p.goto(base); await X.p.waitForTimeout(200);
    const sem = await X.p.evaluate(() => { const l = document.getElementById('viewSeg'); return { list: l.getAttribute('role'), tabs: [...l.children].map(t => [t.getAttribute('role'), t.getAttribute('aria-selected'), t.tabIndex, t.getAttribute('aria-controls')].join(':')) }; });
    ok('the view bar is a tab list of three tabs', sem.list === 'tablist' && sem.tabs.join(' ') === 'tab:true:0:hrView tab:false:-1:pdView tab:false:-1:moView', JSON.stringify(sem));
    ok('each view is named by its tab', await X.p.evaluate(() => ['hrView', 'pdView', 'moView'].every(id => { const m = document.getElementById(id), t = document.getElementById(m.getAttribute('aria-labelledby')); return t && t.getAttribute('aria-controls') === id; })));
    await X.p.focus('#viewSeg [data-v="hr"]');
    await X.p.keyboard.press('ArrowRight'); await X.p.waitForTimeout(100);
    ok('ArrowRight opens Per diem and moves focus to its tab', !(await X.p.$eval('#pdView', e => e.hidden)) && (await X.p.evaluate(() => document.activeElement.dataset.v)) === 'pd' && (await A(X.p, '#viewSeg [data-v="pd"]', 'aria-selected')) === 'true');
    await X.p.keyboard.press('End'); await X.p.waitForTimeout(100);
    ok('End opens Months', !(await X.p.$eval('#moView', e => e.hidden)) && (await X.p.evaluate(() => document.activeElement.dataset.v)) === 'mo');
    await X.p.keyboard.press('ArrowRight'); await X.p.waitForTimeout(100);
    ok('ArrowRight from the last tab wraps to Hours', !(await X.p.$eval('#hrView', e => e.hidden)) && (await X.p.evaluate(() => document.activeElement.dataset.v)) === 'hr');
    await X.p.keyboard.press('ArrowLeft'); await X.p.keyboard.press('Home'); await X.p.waitForTimeout(100);
    ok('Home goes back to Hours, and only the open tab is a Tab stop', await X.p.evaluate(() => [...document.querySelectorAll('#viewSeg [role="tab"]')].map(t => t.tabIndex).join() === '0,-1,-1' && document.activeElement.dataset.v === 'hr'));
    await X.p.keyboard.press('Tab');
    ok('Tab leaves the tab list for the page', await X.p.evaluate(() => !document.getElementById('viewSeg').contains(document.activeElement)), await act(X.p));
    // the slide thumb still sits under the open tab
    await tap(X.p, '#viewSeg [data-v="mo"]'); await X.p.waitForTimeout(400);
    const th = await X.p.evaluate(() => { const s = document.getElementById('viewSeg'), t = s.querySelector('[data-v="mo"]'); return [parseFloat(s.style.getPropertyValue('--px')), t.offsetLeft]; });
    ok('the thumb follows the open tab', th[0] === th[1], th.join(' vs '));
    ok('2: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  // ---- 3: the tab title says which tool is open ----
  {
    const X = await mk({ [HK]: hours() });
    await X.p.goto(base + '#perdiem'); await X.p.waitForTimeout(200);
    ok('#perdiem: the title names per diem', /^Per Diem Rates/.test(await X.p.title()), await X.p.title());
    await tap(X.p, '#viewSeg [data-v="mo"]'); await X.p.waitForTimeout(100);
    ok('Months: the title names months', /^Working Hours by Month/.test(await X.p.title()), await X.p.title());
    await tap(X.p, '#viewSeg [data-v="hr"]'); await X.p.waitForTimeout(100);
    ok('Hours: the title is the calculator\'s own', (await X.p.title()) === 'Shift Hours Calculator', await X.p.title());
    ok('3: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  // ---- 4: Back after switching views returns to the first view, then leaves; the address keeps no view hash ----
  {
    const X = await mk({ [HK]: hours(), 'shift-hours-view': 'hr' });
    await X.p.goto('about:blank'); // something to go back to
    await X.p.goto(base); await X.p.waitForTimeout(200);
    const len0 = await X.p.evaluate(() => history.length);
    await tap(X.p, '#viewSeg [data-v="pd"]'); await X.p.waitForTimeout(100);
    await tap(X.p, '#viewSeg [data-v="mo"]'); await X.p.waitForTimeout(100);
    ok('two switches add one history step', (await X.p.evaluate(() => history.length)) === len0 + 1, (await X.p.evaluate(() => history.length)) + ' vs ' + len0);
    ok('and the address has no view hash', !(await X.p.evaluate(() => location.hash)), await X.p.evaluate(() => location.href));
    await X.p.goBack(); await X.p.waitForTimeout(200);
    ok('Back opens Hours again, still on this page', !(await X.p.$eval('#hrView', e => e.hidden).catch(() => true)) && (await A(X.p, '#viewSeg [data-v="hr"]', 'aria-selected')) === 'true' && (await X.p.evaluate(() => location.pathname)) === new URL(base).pathname, await X.p.evaluate(() => location.href));
    ok('and Hours is the remembered view', (await X.p.evaluate(() => localStorage.getItem('shift-hours-view'))) === 'hr');
    await X.p.goForward(); await X.p.waitForTimeout(200);
    ok('Forward opens Months again', !(await X.p.$eval('#moView', e => e.hidden)) && (await X.p.evaluate(() => localStorage.getItem('shift-hours-view'))) === 'mo');
    // back on the first view by a tap: the extra step is taken back, so the next Back leaves the page
    await tap(X.p, '#viewSeg [data-v="hr"]'); await X.p.waitForTimeout(300);
    ok('a tap back to Hours leaves no extra step', !(await X.p.evaluate(() => history.state && history.state.shv)) && !(await X.p.$eval('#hrView', e => e.hidden)), JSON.stringify(await X.p.evaluate(() => history.state)));
    // a #months link still opens Months, and a tap still drops the hash so the remembered view wins on reload
    await X.p.goto('about:blank'); await X.p.goto(base + '#months'); await X.p.waitForTimeout(200);
    ok('#months opens Months', !(await X.p.$eval('#moView', e => e.hidden)));
    await tap(X.p, '#viewSeg [data-v="pd"]'); await X.p.waitForTimeout(100);
    ok('a tap drops #months from the address', !(await X.p.evaluate(() => location.hash)), await X.p.evaluate(() => location.href));
    await X.p.goBack(); await X.p.waitForTimeout(200);
    ok('Back from there opens Months', !(await X.p.$eval('#moView', e => e.hidden)));
    ok('4: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
