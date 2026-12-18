// Checks for the 2026-12-18 revamp of the Months view and the page's shared look. Each block has a check that
// fails on the page before the revamp (a481b4f).
// usage: node tests/revamp-months.test.js <base> <w> <h> <mobile 0/1> <scheme>
process.env.TZ = 'America/New_York'; // the dates below are wall-clock times there, like the browser's timezoneId
const { chromium } = require('playwright');
const [base = 'http://127.0.0.1:8854/', w = '402', h = '874', mobile = '1', scheme = 'light'] = process.argv.slice(2);
const R = []; const ok = (n, c, i) => R.push((c ? 'PASS ' : 'FAIL ') + n + (i !== undefined ? '  [' + i + ']' : ''));
const phone = mobile === '1';

(async () => {
  const b = await chromium.launch();
  const mk = async (seed, o = {}) => {
    const ctx = await b.newContext({ viewport: { width: o.w || +w, height: o.h || +h }, isMobile: phone, hasTouch: phone, colorScheme: scheme, serviceWorkers: 'block', timezoneId: 'America/New_York', reducedMotion: o.rm ? 'reduce' : 'no-preference' });
    await ctx.route(/beacon\.min\.js|fonts\.googleapis|fonts\.gstatic/, r => r.abort());
    if (seed) await ctx.addInitScript(S => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); Object.entries(S).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); } }, seed);
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console ' + m.text()); });
    if (o.clock) await p.clock.install({ time: o.clock });
    return { ctx, p, errs };
  };
  const T = (p, sel) => p.$eval(sel, e => e.textContent.trim());
  const NOW = new Date('2026-12-17T15:40:00');
  const guard = async (n, f) => { try { await f(); } catch (e) { ok('block ' + n + ' ran', false, String(e.message).split('\n')[0]); } };

  // ---- 1: on the narrowest phones a long month name and the This month key don't overlap ----
  for (const vw of [320, 360]) {
    const A = await mk({}, { w: vw, clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const bad = [];
    for (let m = 0; m < 12; m++) {
      await A.p.evaluate(m => window.__months.go(2027, m), m);
      const r = await A.p.evaluate(() => { const n = document.getElementById('moName'), k = document.getElementById('moToday'); return { over: n.scrollWidth > n.clientWidth + 1, gap: k.getBoundingClientRect().left - n.getBoundingClientRect().right, name: n.textContent }; });
      if (r.over || r.gap < 0) bad.push(r.name + (r.over ? ' spills' : ' gap ' + r.gap.toFixed(1)));
    }
    ok(vw + 'px: every month name fits beside This month', !bad.length, bad.join(', '));
    ok('1 (' + vw + '): no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 2: today and this month in ember stay readable (WCAG AA 4.5:1) wherever they are marked ----
  await guard(2, async () => {
    const A = await mk({}, { clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const cr = sel => A.p.$eval(sel, (el) => {
      const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      const L = s => { const [r, g, b] = s.match(/[\d.]+/g).map(Number); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
      let bg; for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(c)) { bg = c; break; } }
      const a = L(getComputedStyle(el).color), z = L(bg); return +((Math.max(a, z) + .05) / (Math.min(a, z) + .05)).toFixed(2);
    });
    const today = await cr('#moCal .d.now'), tile = await cr('#moMonths .mo.now b');
    ok('today in the calendar reads at 4.5:1 or more', today >= 4.5, today);
    ok('this month\'s tile number reads at 4.5:1 or more', tile >= 4.5, tile);
    await A.p.evaluate(() => window.__months.go(2026, 0));
    ok('this month\'s tile keeps its ember number while another month is shown', await A.p.$eval('#moMonths .mo.now b', e => getComputedStyle(e).color === getComputedStyle(document.getElementById('moHrs')).color));
    await A.p.evaluate(() => { window.__perdiem.setView('pd'); });
    await A.p.waitForFunction(() => !document.getElementById('pdEmpty').textContent.includes('Loading'), null, { timeout: 10000 }).catch(() => {});
    await A.p.fill('#pdQ', '80202'); await A.p.clock.runFor(500); await A.p.keyboard.press('Enter'); await A.p.clock.runFor(500);
    const pdm = await A.p.$('#pdMonths .mo.now') ? await cr('#pdMonths .mo.now b') : 0;
    ok('per diem: this month\'s lodging reads at 4.5:1 or more', pdm >= 4.5, pdm);
    ok('2: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 3: year keys beside "2026 by month" step a whole year, keeping the month ----
  await guard(3, async () => {
    const A = await mk({}, { clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const tap = async sel => { if (phone) await A.p.tap(sel, { timeout: 3000 }); else await A.p.click(sel, { timeout: 3000 }); await A.p.clock.runFor(50); };
    await tap('#moYNext');
    ok('next year: December 2027, 2027 by month', (await T(A.p, '#moName')) === 'December 2027' && (await T(A.p, '#moYearTitle')) === '2027 by month', await T(A.p, '#moName'));
    ok('next year: hours and total follow (184, 2,088 hrs)', (await T(A.p, '#moHrs')).startsWith('184') && (await T(A.p, '#moYTot')) === '2,088 hrs', (await T(A.p, '#moHrs')) + ' / ' + (await T(A.p, '#moYTot')));
    ok('next year: said to a screen reader', /December 2027/.test(await T(A.p, '#moStatus')), await T(A.p, '#moStatus'));
    await tap('#moYPrev'); await tap('#moYPrev');
    ok('two years back: December 2025', (await T(A.p, '#moName')) === 'December 2025' && (await T(A.p, '#moYearTitle')) === '2025 by month', await T(A.p, '#moName'));
    await A.p.$eval('#moYPrev', e => e.scrollIntoView({ block: 'center' }));
    const keys = await A.p.$$eval('#moYPrev, #moYNext', l => l.map(k => { const r = k.getBoundingClientRect(); const hit = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (e === k || k.contains(e)); }; return { label: k.getAttribute('aria-label'), w: r.width, hit: hit(r.left - 4, r.top - 4) && hit(r.right + 4, r.bottom + 4) }; }));
    ok('year keys are named and take a finger 44px wide', keys.length === 2 && keys.every(k => k.label && k.hit), JSON.stringify(keys));
    for (const vw of [320, +w]) {
      await A.p.setViewportSize({ width: vw, height: +h }); await A.p.clock.runFor(100);
      const fit = await A.p.evaluate(() => { const t = document.getElementById('moYTot').getBoundingClientRect(), n = document.getElementById('moYNext').getBoundingClientRect(), c = document.querySelector('#moView .myear').getBoundingClientRect(); return t.left - n.right >= 8 && t.right <= c.right && t.top < n.bottom; });
      ok(vw + 'px: year keys, title and total share one line', fit);
    }
    ok('3: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 4: keyboard: arrows step months, Shift+arrows years; a tile keeps focus after Enter or an arrow ----
  await guard(4, async () => {
    const A = await mk({}, { clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const key = async k => { await A.p.keyboard.press(k); await A.p.clock.runFor(30); };
    await A.p.focus('#moNext'); await key('ArrowRight');
    ok('ArrowRight on the month key: January 2027', (await T(A.p, '#moName')) === 'January 2027', await T(A.p, '#moName'));
    await key('Shift+ArrowLeft');
    ok('Shift+ArrowLeft: January 2026', (await T(A.p, '#moName')) === 'January 2026', await T(A.p, '#moName'));
    await A.p.evaluate(() => document.activeElement.blur()); await key('ArrowLeft');
    ok('ArrowLeft with nothing focused: December 2025', (await T(A.p, '#moName')) === 'December 2025', await T(A.p, '#moName'));
    await A.p.focus('#moMonths .mo[data-m="2"]'); await key('Enter');
    const f1 = await A.p.evaluate(() => { const a = document.activeElement; return a && a.classList.contains('mo') ? a.dataset.m + ' ' + a.getAttribute('aria-current') : a && (a.id || a.tagName); });
    ok('Enter on the Mar tile opens March and focus stays on that tile', (await T(A.p, '#moName')) === 'March 2025' && f1 === '2 true', f1);
    await key('ArrowRight');
    const f2 = await A.p.evaluate(() => { const a = document.activeElement; return a && a.classList.contains('mo') ? a.dataset.m : a && (a.id || a.tagName); });
    ok('ArrowRight on a tile: April, focus moves to the Apr tile', (await T(A.p, '#moName')) === 'April 2025' && f2 === '3', f2);
    // back to this month with an arrow while This month has focus: focus is not lost
    await A.p.evaluate(() => window.__months.go(2027, 0)); await A.p.focus('#moToday'); await key('ArrowLeft');
    ok('an arrow back to this month moves focus off the hidden This month key', (await T(A.p, '#moName')) === 'December 2026' && (await A.p.evaluate(() => document.activeElement.id)) === 'moNext', await A.p.evaluate(() => document.activeElement.id));
    // arrows elsewhere on the page are left alone
    await A.p.focus('#viewSeg [data-v="mo"]'); await key('ArrowLeft');
    ok('an arrow on the view bar does not change the month', (await T(A.p, '#moName')) === 'December 2026', await T(A.p, '#moName'));
    await A.p.evaluate(() => window.__perdiem.setView('hr')); await A.p.evaluate(() => document.activeElement.blur()); await key('ArrowLeft');
    await A.p.evaluate(() => window.__perdiem.setView('mo'));
    ok('arrows do nothing while Months is not showing', (await T(A.p, '#moName')) === 'December 2026', await T(A.p, '#moName'));
    ok('4: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 5: a page left open and in view past midnight moves today's mark (and this month) along ----
  await guard(5, async () => {
    const A = await mk({}, { clock: new Date('2026-12-17T23:59:00') });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const now = () => A.p.$$eval('#moCal .d.now', l => l.map(e => e.textContent).join());
    ok('before midnight today is the 17th', (await now()) === '17', await now());
    await A.p.clock.runFor(2 * 60e3); await A.p.waitForTimeout(50);
    ok('after midnight, with the page in view, today is the 18th', (await now()) === '18', await now());
    await A.p.clock.setSystemTime(new Date('2026-12-31T23:58:00')); await A.p.evaluate(() => window.__months.show());
    await A.p.clock.runFor(4 * 60e3); await A.p.waitForTimeout(50);
    ok('into a new month: the view follows to January 2027, today the 1st', (await T(A.p, '#moName')) === 'January 2027' && (await now()) === '1', (await T(A.p, '#moName')) + ' ' + (await now()));
    ok('and This month stays hidden', await A.p.$eval('#moToday', e => e.hidden));
    await A.p.evaluate(() => window.__months.go(2027, 2)); await A.p.clock.runFor(24 * 3600e3); await A.p.waitForTimeout(50);
    ok('someone looking at March stays on March after midnight', (await T(A.p, '#moName')) === 'March 2027', await T(A.p, '#moName'));
    // left on the Hours view over the new year, then opened: Months opens on the new this month
    await A.p.evaluate(() => { window.__months.go(2027, 0); window.__perdiem.setView('hr'); });
    await A.p.clock.setSystemTime(new Date('2027-02-01T08:00:00')); await A.p.clock.runFor(1000);
    await A.p.evaluate(() => window.__perdiem.setView('mo')); await A.p.clock.runFor(50);
    ok('opened after a month away: February 2027, today the 1st', (await T(A.p, '#moName')) === 'February 2027' && (await now()) === '1', (await T(A.p, '#moName')) + ' ' + (await now()));
    ok('5: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 6: what a screen reader hears: the calendar's name describes it, this month's tile says so ----
  await guard(6, async () => {
    const A = await mk({}, { clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const lab = () => A.p.getAttribute('#moCal', 'aria-label');
    ok('calendar name: workdays, weekend days, today and the holiday with its day', (await lab()) === 'Calendar of December 2026: 23 workdays, Monday to Friday, and 8 weekend days. Today is Thursday the 17th. Federal holiday, still 8 hours: Christmas Day, Friday the 25th.', await lab());
    await A.p.evaluate(() => window.__months.go(2027, 0));
    ok('January 2027 (two holidays, no today)', (await lab()) === 'Calendar of January 2027: 21 workdays, Monday to Friday, and 10 weekend days. Federal holidays, still 8 hours: New Year\'s Day, Friday the 1st; Martin Luther King Jr. Day, Monday the 18th.', await lab());
    await A.p.evaluate(() => window.__months.go(2026, 2));
    ok('March 2026 (no holiday)', (await lab()) === 'Calendar of March 2026: 22 workdays, Monday to Friday, and 9 weekend days.', await lab());
    const tiles = await A.p.$$eval('#moMonths .mo', l => l.filter(e => /this month/.test(e.getAttribute('aria-label'))).map(e => e.getAttribute('aria-label')));
    ok('only the December tile says "this month"', tiles.length === 1 && tiles[0] === 'December 2026, 184 hours, this month', tiles.join(' | '));
    ok('the year\'s holiday list is a named group', (await A.p.getAttribute('#moYHols', 'role')) === 'group');
    ok('6: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 7: desktop: the two columns of Months end close together (no tall empty space under the calendar) ----
  if (+w >= 900) await guard(7, async () => {
    const A = await mk({}, { clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const m = await A.p.evaluate(() => { const end = c => Math.max(...[...c.children].filter(k => k.offsetParent && !k.matches('details')).map(k => k.getBoundingClientRect().bottom)); const [l, r] = document.querySelectorAll('#moView .mogrid > .card'); const rows = new Set([...document.querySelectorAll('#moMonths .mo')].map(t => Math.round(t.getBoundingClientRect().top))).size; return { l: end(l), r: end(r), rows, panel: document.querySelector('#moView .mogrid').getBoundingClientRect().bottom }; });
    ok('December 2026: the left column ends within 60px of the right', Math.abs(m.r - m.l) <= 60, Math.round(m.l) + ' vs ' + Math.round(m.r));
    ok('the year is two rows of six', m.rows === 2, m.rows);
    ok('the whole Months panel fits a 900px-tall window', m.panel <= 900, Math.round(m.panel));
    ok('7: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 8: tablets and half-width windows (641 to 899px): the header subtitle keeps to one line ----
  await guard(8, async () => {
    for (const vw of [641, 768, 899]) {
      const A = await mk({}, { w: vw, clock: NOW });
      await A.p.goto(base); await A.p.clock.runFor(300);
      const r = await A.p.evaluate(() => { const s = document.querySelector('header .sub'), lh = parseFloat(getComputedStyle(s).lineHeight); const l = document.getElementById('fmtLabel').getBoundingClientRect(); return { lines: Math.round(s.getBoundingClientRect().height / lh), label: l.width, named: document.querySelector('.fmtbox .seg').getAttribute('aria-labelledby') === 'fmtLabel' }; });
      ok(vw + 'px: subtitle on one line, "Clock format" kept for screen readers only', r.lines === 1 && r.label <= 1 && r.named, JSON.stringify(r));
      await A.ctx.close();
    }
    const D = await mk({}, { w: 900, clock: NOW });
    await D.p.goto(base); await D.p.clock.runFor(300);
    ok('900px: "Clock format" shows again on desktop', (await D.p.$eval('#fmtLabel', e => e.getBoundingClientRect().width)) > 20);
    await D.ctx.close();
  });

  // ---- 9: hovering a month or year arrow firms its outline, like Copy, Clear and the other keys ----
  if (!phone) await guard(9, async () => {
    const A = await mk({}, { clock: NOW });
    await A.p.goto(base + '#months'); await A.p.clock.runFor(300);
    const bc = sel => A.p.$eval(sel, e => getComputedStyle(e).borderTopColor);
    await A.p.hover('#moCopy'); await A.p.clock.runFor(300); await A.p.waitForTimeout(250);
    const copy = await bc('#moCopy');
    for (const k of ['#moNext', '#moYPrev']) {
      const before = await bc(k); await A.p.hover(k); await A.p.clock.runFor(300); await A.p.waitForTimeout(250);
      ok(k + ' outline firms on hover, the same as Copy', (await bc(k)) === copy && before !== copy, before + ' -> ' + (await bc(k)) + ' (Copy ' + copy + ')');
    }
    ok('9: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  // ---- 10: Graphite Tool: no soft shadow anywhere, only the 1px solid key lip ----
  await guard(10, async () => {
    const A = await mk({}, { clock: NOW });
    const soft = [];
    for (const v of ['', '#perdiem', '#months']) {
      await A.p.goto(base + v); await A.p.clock.runFor(400);
      soft.push(...await A.p.evaluate(() => { const out = []; document.querySelectorAll('*').forEach(e => { for (const ps of [null, '::before', '::after']) { const sh = getComputedStyle(e, ps).boxShadow; if (sh && sh !== 'none' && sh.split(/,(?![^(]*\))/).some(x => { const n = x.replace(/rgba?\([^)]*\)/, '').match(/-?[\d.]+px/g) || []; return n.length >= 3 && parseFloat(n[2]) > 0; })) out.push((e.id || e.className || e.tagName) + (ps || '') + ': ' + sh); } }); return out; }));
    }
    ok('no blurred shadow on any element (the view bar thumb had one)', !soft.length, [...new Set(soft)].join(' | '));
    ok('the view bar thumb keeps its solid lip', /0px 1px 0px/.test(await A.p.$eval('#viewSeg', e => getComputedStyle(e, '::before').boxShadow)));
    ok('10: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  });

  console.log(R.join('\n'));
  await b.close();
  process.exit(R.some(r => r.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log('CRASH ' + e.stack); process.exit(2); });
