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
  try { // the page before has no history step: Back leaves it, so this block stops early there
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
    ok('and Hours is the remembered view', (await X.p.evaluate(() => localStorage.getItem('shift-hours-view')).catch(() => null)) === 'hr');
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
  } catch (e) { ok('4 ran to the end', false, String(e.message).split('\n')[0]); }

  // ---- 5: the timecard speaks whole day names and each row's state, and stays quiet while you type ----
  {
    const X = await mk({ [HK]: hours([wk('700', '330', '30'), blank(), blank(), { s: d('645', 'am'), e: d('', 'pm'), brk: '', adj: 0 }, blank(), blank(), blank()]) });
    await X.p.goto(base); await X.p.waitForTimeout(300);
    ok('a folded day: whole name, times, break, hours', (await A(X.p, '#wd0', 'aria-label')) === 'Monday: 7:00 AM to 3:30 PM, 30 minute break, 8.00 hours. Edit', await A(X.p, '#wd0', 'aria-label'));
    ok('an empty day: Add Tuesday', (await A(X.p, '#wd1', 'aria-label')) === 'Add Tuesday', await A(X.p, '#wd1', 'aria-label'));
    ok('today is named (Thursday), and an unfinished day says it is not counted', (await A(X.p, '#wd3', 'aria-label')) === 'Thursday, today: not finished, not counted', await A(X.p, '#wd3', 'aria-label'));
    ok('boxes use the whole day name', (await A(X.p, '#w3e', 'aria-label')) === 'Thursday end' && (await A(X.p, '#w3b', 'aria-label')) === 'Thursday break minutes' && (await A(X.p, '#wdone3', 'aria-label')) === 'Done with Thursday');
    ok('the day notes and the not-counted line are not live regions (each box reads its note)', await X.p.evaluate(() => ![...document.querySelectorAll('#wrows .wmsg, #wWarn')].some(e => e.getAttribute('aria-live') || e.getAttribute('role')) && document.getElementById('w3e').getAttribute('aria-describedby') === 'wmsg3'));
    await X.p.waitForTimeout(800); await X.p.clock.runFor(1000);
    const before = await T(X.p, '#status');
    await X.p.focus('#w3e'); await X.p.keyboard.type('3'); await X.p.clock.runFor(1000); await X.p.waitForTimeout(50);
    ok('typing in the timecard does not repeat the calculator total', (await T(X.p, '#status')) === before, await T(X.p, '#status'));
    await X.p.keyboard.type('30'); await X.p.keyboard.press('Enter'); await X.p.keyboard.press('Enter'); await X.p.waitForTimeout(50);
    ok('Enter through the last box folds the day and keeps focus on its line', (await act(X.p)) === 'wd3' && (await X.p.$eval('#wr3', e => e.classList.contains('m-fold'))), await act(X.p));
    ok('and the fold says the day and the week', (await T(X.p, '#status')) === 'Thursday: 8.75 hours. Week total 16.75 hours.', await T(X.p, '#status'));
    await X.p.keyboard.press('Enter'); await X.p.waitForTimeout(50);
    ok('Enter on the line opens the day at its first box', (await act(X.p)) === 'w3s' && (await A(X.p, '#wd3', 'aria-expanded')) === 'true', await act(X.p));
    await X.p.focus('#wd3'); await X.p.keyboard.press('Escape'); await X.p.waitForTimeout(50);
    ok('Escape on the open day\'s own line folds it', (await X.p.$eval('#wr3', e => e.classList.contains('m-fold'))) && (await A(X.p, '#wd3', 'aria-expanded')) === 'false' && (await act(X.p)) === 'wd3');
    await tap(X.p, '#clearWeek'); await tap(X.p, '#clearWeek'); await X.p.waitForTimeout(50);
    ok('Clear week says so', (await T(X.p, '#status')) === 'Week cleared', await T(X.p, '#status'));
    ok('5: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  // ---- 6: Help is short sections under plain headings, the same build in all three views, and says what the page does ----
  {
    const X = await mk({ [HK]: hours() });
    await X.p.goto(base); await X.p.waitForTimeout(200);
    const H = await X.p.evaluate(() => ['#howDisc', '#pdView details.help', '#moView details.help'].map(q => { const d = document.querySelector(q); return { heads: [...d.querySelectorAll('h2')].map(h => h.textContent), lists: d.querySelectorAll('.hbody > ul').length, text: d.textContent.replace(/\s+/g, ' ') }; }));
    ok('How it works has five sections', H[0].heads.join('|') === 'Typing times|Breaks and rounding|Punch clock|Weekly timecard|Your data and offline' && H[0].lists === 5, H[0].heads.join('|'));
    ok('How per diem works has three', H[1].heads.join('|') === 'What it covers|Trip total|Where the rates come from' && H[1].lists === 3, H[1].heads.join('|'));
    ok('How months work has two', H[2].heads.join('|') === 'How hours are counted|Federal holidays' && H[2].lists === 2, H[2].heads.join('|'));
    ok('the typing tip is still filled in by the page', /Type 915 for 9:15/.test(H[0].text), H[0].text.slice(0, 80));
    ok('Help says rounding is of the times, and that breaks can be rounded too', /rounds the start and end times, not the total/.test(H[0].text) && /Round breaks too/.test(H[0].text));
    ok('Help says an unfinished day is left out of the week total', /not finished is left out of the week total/.test(H[0].text));
    ok('the rate year is not pinned on the Defense Department line', !/season\. The rate year/.test(H[1].text) && /rate year runs Oct 1 to Sep 30/.test(H[1].text));
    ok('Juneteenth counts from 2021, as the page computes it', /Juneteenth \(from 2021\)/.test(H[2].text) && (await X.p.evaluate(() => window.__months.holidays(2020).some(h => /Juneteenth/.test(h.name)))) === false);
    ok('6: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  // ---- 7: an open Help shows an upright minus key, not a tilted diamond ----
  {
    const X = await mk({ [HK]: hours() });
    await X.p.goto(base); await X.p.waitForTimeout(200);
    await tap(X.p, '#howDisc > summary'); await X.p.waitForTimeout(400);
    const k = await X.p.evaluate(() => { const c = getComputedStyle(document.querySelector('#howDisc > summary'), '::after'); return [c.transform, c.content]; });
    ok('Help opens on a tap of its line', await X.p.$eval('#howDisc', e => e.open));
    ok('its key is upright and reads minus', k[0] === 'none' && k[1] === '"\u2212"', k.join(' '));
    ok('7: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  // ---- 8: a Help key in the header opens the open view's Help, in every view, and fits a 320px phone ----
  {
    const X = await mk({ [HK]: hours() });
    for (const [hash, id] of [['#hours', 'howDisc'], ['#perdiem', 'pdHelp'], ['#months', 'moHelp']]) {
      await X.p.goto('about:blank'); await X.p.goto(base + hash); await X.p.waitForTimeout(300);
      const before = await X.p.$eval('#' + id, e => e.open);
      await tap(X.p, '#helpKey'); await X.p.waitForTimeout(900);
      const r = await X.p.evaluate(id => { const d = document.getElementById(id), s = d.querySelector('summary'); return { open: d.open, focus: document.activeElement === s, top: Math.round(s.getBoundingClientRect().top), end: Math.round(d.getBoundingClientRect().bottom - innerHeight) }; }, id);
      // its line at the top, or (Help near the page's end) all of it in view
      ok(hash + ': the Help key opens this view\'s Help, focused and in view', !before && r.open && r.focus && r.top >= -2 && (r.top < 80 || r.end <= 2), JSON.stringify(r));
    }
    ok('the key is named Help and is a 44px target on phones', (await A(X.p, '#helpKey', 'aria-label')) === 'Help' && ((mobile !== '1' || +w > 640) || (await X.p.$eval('#helpKey', e => e.offsetWidth >= 44 && e.offsetHeight >= 44))));
    ok('8: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
    const N = await mk({ [HK]: hours() }, { w: 320 });
    await N.p.goto(base); await N.p.waitForTimeout(300);
    const fit = await N.p.evaluate(() => { const h = document.querySelector('header'), k = document.getElementById('helpKey').getBoundingClientRect(), f = document.querySelector('.fmtbox').getBoundingClientRect(), b = document.querySelector('.brand').getBoundingClientRect(); return { right: Math.round(k.right), wide: h.scrollWidth <= h.clientWidth, apart: b.right <= f.left && f.right <= k.left, page: document.documentElement.scrollWidth <= innerWidth }; });
    ok('at 320px the header holds brand, 12/24 and Help side by side, nothing cut', fit.wide && fit.apart && fit.page && fit.right <= 310, JSON.stringify(fit));
    await N.ctx.close();
  }

  // ---- 9: on phones (640px and under), the header, Settings and timecard keys are 44px targets ----
  if (mobile === '1' && +w <= 640) {
    const X = await mk({ [HK]: hours([wk('700', '330', '30'), blank(), blank(), { s: d('645', 'am'), e: d('', 'pm'), brk: '', adj: 0 }, blank(), blank(), blank()], { nBreaks: 1 }) });
    await X.p.goto(base); await X.p.waitForTimeout(200);
    await tap(X.p, '#settingsDisc > summary'); await X.p.waitForTimeout(100);
    const small = await X.p.evaluate(() => [...document.querySelectorAll('.fmtbox .seg button, #helpKey, .settings .srow:not([hidden]) > .seg button, #wdone3, #clearWeek, .wrow.m-add .wsum')].filter(e => e.offsetHeight && e.offsetHeight < 44).map(e => (e.id || e.textContent.trim()) + ' ' + e.offsetHeight));
    ok('no key under 44px tall among them', !small.length, small.join(', '));
    ok('9: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  // ---- 10: below desktop width, a day's In / Out (its only visible labels) are readable, 4.5:1 or more ----
  if (+w < 900) {
    const X = await mk({ [HK]: hours() });
    await X.p.goto(base); await X.p.waitForTimeout(200);
    await tap(X.p, '#wd5'); await X.p.waitForTimeout(50);
    const c = await X.p.evaluate(() => {
      const rgb = s => s.match(/[\d.]+/g).slice(0, 3).map(Number), lum = a => { const v = a.map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
      const i = document.getElementById('w5s'), f = lum(rgb(getComputedStyle(i, '::placeholder').color)), bg = lum(rgb(getComputedStyle(i).backgroundColor));
      return { label: getComputedStyle(i.closest('.wf').querySelector('.wlab')).position, ratio: +((Math.max(f, bg) + .05) / (Math.min(f, bg) + .05)).toFixed(2) };
    });
    ok('In is the visible label and reads at 4.5:1 or more', c.label === 'absolute' && c.ratio >= 4.5, JSON.stringify(c));
    ok('10: no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close();
  }

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
