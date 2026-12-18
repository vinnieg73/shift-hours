// Checks for the 2026-12-18 revamp of the punch and shift part of the Hours view.
// usage: node tests/revamp-punch.test.js <base> <w> <h> <mobile 0/1> <scheme>
process.env.TZ = 'America/New_York'; // the dates below are wall-clock times there, like the browser's timezoneId
const { chromium } = require('playwright');
const [base = 'http://127.0.0.1:8851/', w = '402', h = '874', mobile = '1', scheme = 'light'] = process.argv.slice(2);
const R = []; const ok = (n, c, i) => R.push((c ? 'PASS ' : 'FAIL ') + n + (i !== undefined ? '  [' + i + ']' : ''));
const HK = 'shift-hours-v1';
const blank = () => ({ s: { v: '', ap: 'am' }, e: { v: '', ap: 'pm' }, brk: '', adj: 0 });
const br = () => ({ min: '', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } });
const hours = (o = {}) => Object.assign({ fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '', ap: 'am' }, end: { v: '', ap: 'pm' }, liveAt: 0, live: false, outAt: 0, br: [br(), br(), br()], week: Array.from({ length: 7 }, blank) }, o);

// ---- a plain reference for the shift math, written apart from the page ----
// A shift is a stretch of real minutes: it starts at a and lasts until the next time the clock reads b
// (the same reading is no time at all; 0:00 to 24:00 is a whole day). Rounding moves each end on that line.
// A break given as times takes off every minute of the shift whose clock reading falls inside it.
let seed = 20261218; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = a => a[Math.floor(rnd() * a.length)], int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const refRound = (m, step) => { if (!step) return m; const r = ((m % step) + step) % step; return r < step / 2 ? m - r : m - r + step; };
const FRACS = ['5', '25', '75', '1', '33', '999', '01', '0', '50', '05', '7'];
// one time: what to type, and the minute of the day it means
function genTime(fmt, end) {
  const m0 = int(0, 59), style = pick(['digits', 'digits', 'colon', 'pad', 'dec', 'hour']);
  if (fmt === '24') {
    if (end && rnd() < .04) return { v: pick(['2400', '24:00', '24']), ap: 'am', min: 1440 };
    const hh = int(0, 23);
    if (style === 'dec') { const f = pick(FRACS); return { v: hh + '.' + f, ap: 'am', min: hh * 60 + Math.min(59, Math.round(+('0.' + f) * 60)) }; }
    if (style === 'hour') return { v: String(hh), ap: 'am', min: hh * 60 };
    const mm = String(m0).padStart(2, '0');
    return { v: style === 'colon' ? hh + ':' + mm : String(hh).padStart(2, '0') + mm, ap: 'am', min: hh * 60 + m0 };
  }
  const hh = int(1, 12), ap = pick(['am', 'pm']), base = ((hh % 12) + (ap === 'pm' ? 12 : 0)) * 60;
  if (style === 'dec') { const f = pick(FRACS); return { v: hh + '.' + f, ap, min: base + Math.min(59, Math.round(+('0.' + f) * 60)) }; }
  if (style === 'hour') return { v: String(hh), ap, min: base };
  const mm = String(m0).padStart(2, '0');
  return { v: style === 'colon' ? hh + ':' + mm : style === 'pad' && hh < 10 ? '0' + hh + mm : hh + mm, ap, min: base + m0 };
}
function refCompute(c) {
  const { a, b, round, roundBreaks } = c;
  const A = a % 1440, len = b === a ? 0 : (b === 1440 && a === 0) ? 1440 : ((b - a) % 1440 + 1440) % 1440;
  const RA = refRound(A, round), RB = refRound(A + len, round);
  const gross = Math.max(0, RB - RA);
  let brk = 0, block = false;
  if (c.mode === 'min') c.mins.forEach(s => { if (s === '') return; if (!/^\d+$/.test(s) || +s > 1440) block = true; else brk += round && roundBreaks ? refRound(+s, round) : +s; });
  else {
    const iv = [];
    c.times.forEach(([x, y]) => { if (x == null && y == null) return; if (x == null || y == null) { block = true; return; } if (round && roundBreaks) { x = refRound(x, round) % 1440; y = refRound(y, round) % 1440; } x %= 1440; y %= 1440; if (x !== y) iv.push([x, ((y - x) % 1440 + 1440) % 1440]); });
    for (let t = RA; t < RB; t++) { const k = ((t % 1440) + 1440) % 1440; if (iv.some(([x, l]) => ((k - x) % 1440 + 1440) % 1440 < l)) brk++; }
  }
  return { gross, brk, block, total: block ? null : gross - brk };
}
function genCase() {
  const fmt = pick(['12', '24']), round = pick([0, 0, 5, 6, 15]), roundBreaks = pick([0, 1]);
  const s = genTime(fmt, false), e = genTime(fmt, true), n = pick([0, 0, 1, 2, 3]), mode = pick(['min', 'time']);
  const br = [], mins = [], times = [];
  for (let i = 0; i < 3; i++) {
    const m = pick(['', '15', '30', '45', '60', String(int(0, 120)), '7', '8', String(int(200, 900))]);
    let x = genTime(fmt, false), y = genTime(fmt, false);
    // most breaks sit inside the shift, some anywhere (outside, overlapping, wrapping midnight)
    if (rnd() < .6) { const off = int(0, 600), l = int(1, 90), toS = (mm) => { mm = ((mm % 1440) + 1440) % 1440; const hh = Math.floor(mm / 60), mi = mm % 60; return fmt === '24' ? { v: String(hh).padStart(2, '0') + String(mi).padStart(2, '0'), ap: 'am', min: mm } : { v: ((hh % 12) || 12) + String(mi).padStart(2, '0'), ap: hh < 12 ? 'am' : 'pm', min: mm }; }; x = toS(s.min + off); y = toS(s.min + off + l); }
    const half = rnd() < .05 ? pick(['s', 'e']) : '';
    br.push({ min: m, s: { v: half === 's' ? '' : x.v, ap: x.ap }, e: { v: half === 'e' ? '' : y.v, ap: y.ap } });
    if (i < n) { mins.push(m); times.push([half === 's' ? null : x.min, half === 'e' ? null : y.min]); }
  }
  return { st: { fmt, round, roundBreaks, nBreaks: n, breakMode: mode, start: { v: s.v, ap: s.ap }, end: { v: e.v, ap: e.ap }, br }, ref: refCompute({ a: s.min, b: e.min, round, roundBreaks, mode, mins, times }) };
}

(async () => {
  const b = await chromium.launch();
  const mk = async (seedState, o = {}) => {
    const ctx = await b.newContext({ viewport: { width: o.w || +w, height: +h }, isMobile: mobile === '1', hasTouch: mobile === '1', colorScheme: scheme, serviceWorkers: 'block', timezoneId: 'America/New_York' });
    await ctx.route('**/beacon.min.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    if (seedState) await ctx.addInitScript(S => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); Object.entries(S).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); } }, seedState);
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console ' + m.text()); });
    if (o.clock) await p.clock.install({ time: o.clock });
    return { ctx, p, errs };
  };
  const T = (p, sel) => p.$eval(sel, e => e.textContent.trim());
  const V = (p, sel) => p.$eval(sel, e => e.value);
  const tap = (p, sel) => (mobile === '1' ? p.tap(sel) : p.click(sel));
  const stored = (p, k) => p.evaluate(k => JSON.parse(localStorage.getItem(k)), k);
  const noErr = (tag, x) => ok(tag + ': no page errors', !x.errs.length, x.errs.join(' | '));

  // ---- 1: the page's shift math agrees with the plain reference over thousands of shifts ----
  {
    const A = await mk(null);
    await A.p.goto(base); await A.p.waitForTimeout(200);
    const cases = Array.from({ length: +process.env.FUZZ || 6000 }, genCase);
    const got = await A.p.evaluate(list => {
      const H = window.__hours, S = H.S, keep = JSON.stringify(S);
      const res = list.map(c => {
        Object.assign(S, { fmt: c.fmt, round: c.round, roundBreaks: c.roundBreaks, nBreaks: c.nBreaks, breakMode: c.breakMode, start: c.start, end: c.end, br: c.br, live: false, liveAt: 0, outAt: 0 });
        const r = H.compute();
        return { gross: r.gross, brk: r.brk, block: !!r.block, total: r.total, neg: !!r.errs.total, errs: Object.keys(r.errs).filter(k => k !== 'total'), pieces: (r.breaks || []).reduce((s, x) => s + x.len, 0) };
      });
      Object.assign(S, JSON.parse(keep));
      return res;
    }, cases.map(c => c.st));
    const bad = [];
    got.forEach((g, i) => {
      const r = cases[i].ref, c = cases[i].st;
      const why = g.errs.length ? 'field error ' + g.errs.join(',')
        : g.gross !== r.gross ? 'gross ' + g.gross + ' vs ' + r.gross
        : g.block !== r.block ? 'block ' + g.block + ' vs ' + r.block
        : !r.block && g.total !== r.total ? 'total ' + g.total + ' vs ' + r.total
        : !r.block && g.neg !== (r.total < 0) ? 'negative flag'
        : !r.block && c.breakMode === 'time' && g.pieces !== g.brk ? 'pieces ' + g.pieces + ' vs ' + g.brk : '';
      if (why) bad.push(why + ' :: ' + JSON.stringify({ fmt: c.fmt, round: c.round, rb: c.roundBreaks, s: c.start, e: c.end, n: c.nBreaks, mode: c.breakMode, br: c.br.slice(0, c.nBreaks) }));
    });
    ok(cases.length + ' generated shifts: the page agrees with the reference', !bad.length, bad.length + ' differ; first: ' + bad.slice(0, 3).join(' || '));
    noErr('1', A); await A.ctx.close();
  }

  // ---- 2: a whole day, 0:00 to 24:00, is 24 hours (it showed 0.00) ----
  {
    const A = await mk({ [HK]: hours({ fmt: '24', start: { v: '0000', ap: 'am' }, end: { v: '2400', ap: 'am' } }) });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    ok('0000 to 2400 reads 24.00', (await T(A.p, '#hm')).startsWith('24.00') && (await T(A.p, '#hm2')) === '24:00', await T(A.p, '#hm'));
    ok('and its strip line says 00:00 to 24:00', (await T(A.p, '#spanText')) === '00:00 → 24:00', await T(A.p, '#spanText'));
    await A.p.evaluate(() => { document.querySelector('#breakCount button[data-n="1"]').click(); });
    await A.p.fill('#bmin0', '30');
    ok('with a 30 minute break, 23.50', (await T(A.p, '#hm')).startsWith('23.50'), await T(A.p, '#hm'));
    noErr('2', A); await A.ctx.close();
  }

  // ---- 3: a shift of almost a day that rounds to a whole one is 24 hours, not 0 ----
  {
    const A = await mk({ [HK]: hours({ round: 15, start: { v: '451', ap: 'am' }, end: { v: '438', ap: 'am' } }) });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    ok('4:51 AM to 4:38 AM, 15-minute rounding: 24.00', (await T(A.p, '#hm')).startsWith('24.00'), await T(A.p, '#hm'));
    const bd = await T(A.p, '#badges');
    ok('the notes say it was rounded to 4:45 and ends the next day', /Rounded to 4:45 AM – 4:45 AM/.test(bd) && /Ends next day/.test(bd) && !/0 hours/.test(bd), bd);
    // with no rounding the same times are what they were: 23:47
    await A.p.evaluate(() => document.querySelector('#roundSeg button[data-r="0"]').click());
    ok('with rounding off: 23.78', (await T(A.p, '#hm')).startsWith('23.78'), await T(A.p, '#hm'));
    noErr('3', A); await A.ctx.close();
  }

  // ---- 4: a timecard day rounds the same way as the calculator ----
  {
    const A = await mk(null);
    await A.p.goto(base); await A.p.waitForTimeout(200);
    const cases = Array.from({ length: 4000 }, genCase).map(c => ({ ...c, st: { ...c.st, nBreaks: 1, breakMode: 'min' } }));
    // the edges: almost a day rounding to a whole one, and 0:00 to 24:00
    const edge = (fmt, round, s, sa, e, ea) => ({ st: { fmt, round, roundBreaks: 1, nBreaks: 1, breakMode: 'min', start: { v: s, ap: sa }, end: { v: e, ap: ea }, br: [br(), br(), br()] } });
    cases.push(edge('12', 15, '451', 'am', '438', 'am'), edge('12', 15, '1205', 'am', '12', 'am'), edge('24', 6, '0802', '', '0759', ''), edge('24', 0, '0', '', '2400', ''));
    const got = await A.p.evaluate(list => {
      const H = window.__hours, S = H.S, keep = JSON.stringify(S);
      const res = list.map(c => { Object.assign(S, { fmt: c.fmt, round: c.round, roundBreaks: c.roundBreaks }); const d = H.computeDay({ s: c.start, e: c.end, brk: c.br[0].min, adj: 0 }); Object.assign(S, { nBreaks: 1, breakMode: 'min', start: c.start, end: c.end, br: c.br, live: false, liveAt: 0 }); const k = H.compute(); return [d.state, d.total, k.total, !!k.errs.total, !!k.block]; });
      Object.assign(S, JSON.parse(keep)); return res;
    }, cases.map(c => c.st));
    const bad = got.map(([st, dt, ct, neg, blk], i) => (blk || neg ? st !== 'bad' : st !== 'ok' || dt !== ct) ? JSON.stringify([st, dt, ct]) + ' :: ' + JSON.stringify(cases[i].st.start) + JSON.stringify(cases[i].st.end) + ' round ' + cases[i].st.round : '').filter(Boolean);
    ok(cases.length + ' generated days: the timecard total matches the calculator', !bad.length && got.slice(-4).every(g => g[1] === 1440), bad.length + ' differ; first: ' + bad.slice(0, 3).join(' || '));
    noErr('4', A); await A.ctx.close();
  }

  // ---- 5: right after Punch in there is no "same time, so 0 hours" note, and the strip line ends at "now" ----
  {
    const A = await mk({ [HK]: hours() }, { clock: new Date('2026-12-17T08:45:00') });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#punch'); await A.p.waitForTimeout(50);
    ok('just punched in: no note about the same time', !/same time/.test(await T(A.p, '#badges')), await T(A.p, '#badges'));
    ok('the strip line reads 8:45 AM → now', (await T(A.p, '#spanText')) === '8:45 AM → now', await T(A.p, '#spanText'));
    await A.p.clock.runFor(30 * 60e3); await A.p.waitForTimeout(50);
    ok('half an hour on: 0.50, still → now', (await T(A.p, '#hm')).startsWith('0.50') && (await T(A.p, '#spanText')) === '8:45 AM → now', await T(A.p, '#hm') + ' ' + await T(A.p, '#spanText'));
    await tap(A.p, '#punch'); await A.p.waitForTimeout(50);
    ok('punched out: the line shows the end time', (await T(A.p, '#spanText')) === '8:45 AM → 9:15 AM', await T(A.p, '#spanText'));
    // a typed shift with the same start and end still says so
    await A.p.fill('#endIn', '845'); await A.p.locator('#endIn').blur();
    await A.p.evaluate(() => document.getElementById('endIn-am').click());
    ok('typed 8:45 to 8:45 still gets the same-time note', /same time/.test(await T(A.p, '#badges')), await T(A.p, '#badges'));
    noErr('5', A); await A.ctx.close();
  }

  // ---- 6: on the clock, the browser tab shows the running hours, also while the tab is in the background ----
  {
    const A = await mk({ [HK]: hours() }, { clock: new Date('2026-12-17T08:45:00') });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    const title0 = await A.p.title();
    ok('off the clock the title is the plain one', title0 === 'Shift Hours Calculator', title0);
    await tap(A.p, '#punch'); await A.p.waitForTimeout(50);
    ok('punched in: the title reads 0.00 hrs on the clock', (await A.p.title()) === '0.00 hrs on the clock · Shift Hours', await A.p.title());
    ok('and the readout is labelled hours so far', (await T(A.p, '#resLabel')) === 'Decimal hours so far', await T(A.p, '#resLabel'));
    const hide = v => A.p.evaluate(v => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }, v);
    await hide(true);
    await A.p.clock.runFor(90 * 60e3); await A.p.waitForTimeout(50);
    ok('in the background 90 minutes later: 1.50 hrs on the clock', (await A.p.title()) === '1.50 hrs on the clock · Shift Hours', await A.p.title());
    await hide(false);
    await tap(A.p, '#punch'); await A.p.waitForTimeout(50);
    ok('punched out: the plain title and label come back', (await A.p.title()) === title0 && (await T(A.p, '#resLabel')) === 'Decimal hours worked', await A.p.title());
    // off the clock a hidden tab still stops ticking
    await hide(true);
    await A.p.clock.runFor(10 * 60e3); await A.p.waitForTimeout(50);
    ok('off the clock in the background the Now mark is left alone', (await T(A.p, '#nowTxt')) === 'Now 10:15 AM', await T(A.p, '#nowTxt'));
    noErr('6', A); await A.ctx.close();
  }

  // ---- 7: tapping Add again while it still says "Added" asks to replace, then goes back to "Add to Thu" ----
  {
    const A = await mk({ [HK]: hours({ start: { v: '900', ap: 'am' }, end: { v: '500', ap: 'pm' } }) }, { clock: new Date('2026-12-17T17:05:00') });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#addWeek'); await A.p.waitForTimeout(50);
    ok('first tap: Added to Thu', (await T(A.p, '#addWeek')) === 'Added to Thu · 8.00', await T(A.p, '#addWeek'));
    await A.p.clock.runFor(500);
    await tap(A.p, '#addWeek'); await A.p.waitForTimeout(50);
    const armed = await A.p.$eval('#addWeek', e => ({ t: e.textContent, ok: e.classList.contains('ok'), arm: !!e.dataset.arm }));
    ok('a quick second tap asks Replace Thu?, without the Added check', armed.t === 'Replace Thu?' && !armed.ok && armed.arm, JSON.stringify(armed));
    await A.p.clock.runFor(3500); await A.p.waitForTimeout(50);
    const after = await A.p.$eval('#addWeek', e => ({ t: e.textContent, ok: e.classList.contains('ok') }));
    ok('and when the question times out the key is Add to Thu again', after.t === 'Add to Thu' && !after.ok, JSON.stringify(after));
    noErr('7', A); await A.ctx.close();
  }

  // ---- 8: Enter from Start selects the End box's old time, so typing replaces it ----
  {
    const A = await mk({ [HK]: hours({ nBreaks: 1, start: { v: '900', ap: 'am' }, end: { v: '517', ap: 'pm' }, br: [{ min: '30', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } }, br(), br()] }) });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await A.p.focus('#startIn'); await A.p.keyboard.press('Enter'); await A.p.keyboard.type('530');
    ok('Start, Enter, 530: the end is 530', (await V(A.p, '#endIn')) === '530', await V(A.p, '#endIn'));
    await A.p.keyboard.press('Enter'); await A.p.keyboard.type('45');
    ok('End, Enter, 45: the break is 45', (await V(A.p, '#bmin0')) === '45', await V(A.p, '#bmin0'));
    ok('and the total is 7.75', (await T(A.p, '#hm')).startsWith('7.75'), await T(A.p, '#hm'));
    noErr('8', A); await A.ctx.close();
  }

  // ---- 9: 845a, 517p or a pasted "8:45 AM" set AM or PM; the letters are not kept ----
  {
    const A = await mk({ [HK]: hours({ start: { v: '', ap: 'pm' }, end: { v: '', ap: 'am' } }) });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await A.p.focus('#startIn'); await A.p.keyboard.type('845a');
    ok('typing 845a presses AM at once', (await A.p.getAttribute('#startIn-am', 'aria-pressed')) === 'true' && (await V(A.p, '#startIn')) === '845a', await V(A.p, '#startIn'));
    await A.p.keyboard.press('Enter'); await A.p.keyboard.type('5:17 p.m.');
    ok('5:17 p.m. in End presses PM: 8.53', (await A.p.getAttribute('#endIn-pm', 'aria-pressed')) === 'true' && (await T(A.p, '#hm')).startsWith('8.53'), await T(A.p, '#hm'));
    ok('leaving Start showed 845 and no error', (await V(A.p, '#startIn')) === '845' && !(await A.p.$eval('#startIn', e => e.classList.contains('bad'))), await V(A.p, '#startIn'));
    await A.p.locator('#endIn').blur();
    ok('leaving End shows 5:17', (await V(A.p, '#endIn')) === '5:17', await V(A.p, '#endIn'));
    await A.p.waitForTimeout(400);
    const s = await stored(A.p, HK);
    ok('saved without the letters', s.start.v === '845' && s.start.ap === 'am' && s.end.v === '5:17' && s.end.ap === 'pm', JSON.stringify([s.start, s.end]));
    // a paste of a whole time
    await A.p.fill('#startIn', '');
    await A.p.focus('#startIn'); await A.p.keyboard.insertText('9:05 PM'); await A.p.locator('#startIn').blur();
    ok('pasted 9:05 PM: 9:05 with PM pressed', (await V(A.p, '#startIn')) === '9:05' && (await A.p.getAttribute('#startIn-pm', 'aria-pressed')) === 'true', await V(A.p, '#startIn'));
    // 24-hour: the same letters give the 24-hour time
    await tap(A.p, '#fmt24'); await A.p.waitForTimeout(50);
    await A.p.fill('#endIn', '517p'); await A.p.locator('#endIn').blur();
    ok('24-hour: 517p becomes 1717', (await V(A.p, '#endIn')) === '1717', await V(A.p, '#endIn'));
    await A.p.fill('#endIn', '13p'); await A.p.locator('#endIn').blur();
    ok('24-hour: 13p is still an error', await A.p.$eval('#endIn', e => e.classList.contains('bad')), await V(A.p, '#endIn'));
    // what already worked is read as before
    const same = await A.p.evaluate(() => ['845', '8:45', '8.75', '0845', '12', '1230', '9,5'].map(v => JSON.stringify(window.__hours.parse(v, '12'))));
    ok('times without letters are read as before', same.join(' ') === '{"h":8,"m":45,"dec":false,"approx":false} {"h":8,"m":45,"dec":false,"approx":false} {"h":8,"m":45,"dec":true,"approx":false} {"h":8,"m":45,"dec":false,"approx":false} {"h":12,"m":0,"dec":false,"approx":false} {"h":12,"m":30,"dec":false,"approx":false} {"h":9,"m":30,"dec":true,"approx":false}', same.join(' '));
    // the timecard's boxes are the same kind of box
    await tap(A.p, '#fmt12'); await A.p.waitForTimeout(50);
    await tap(A.p, '#wd0'); await A.p.waitForTimeout(50);
    await A.p.fill('#w0s', '7a'); await A.p.locator('#w0s').blur();
    ok('timecard: 7a gives 7 with AM', (await V(A.p, '#w0s')) === '7' && (await A.p.getAttribute('#w0s-am', 'aria-pressed')) === 'true', await V(A.p, '#w0s'));
    noErr('9', A); await A.ctx.close();
  }

  // ---- 10: on a wide screen the punch strip sits at the foot of the result column, level with the panel's bottom ----
  {
    const A = await mk({ [HK]: hours({ nBreaks: 1, start: { v: '845', ap: 'am' }, end: { v: '517', ap: 'pm' }, br: [{ min: '30', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } }, br(), br()] }) });
    await A.p.goto(base); await A.p.waitForTimeout(300);
    const g = await A.p.evaluate(() => { const q = s => document.querySelector(s).getBoundingClientRect(); const r = q('#form .result'), d = q('#dial'), a = q('.addrow'), c = q('.strip .cell'); return { gap: r.bottom - d.bottom, after: d.top - a.bottom, cell: c.height, pad: parseFloat(getComputedStyle(document.querySelector('#form .result')).paddingBottom) }; });
    if (+w >= 900) ok('desktop: the strip ends at the panel padding, cells 30px tall', Math.abs(g.gap - g.pad) < 2 && g.cell === 30, JSON.stringify(g));
    else ok('phone: the strip follows Add to day as before, cells 22px', Math.abs(g.after - 14) < 2 && g.cell === 22, JSON.stringify(g));
    const hs = await A.p.$$eval('#punch, #clear, #copyDec, #copyHm, #addWeek', l => l.map(e => e.id + ':' + e.getBoundingClientRect().height));
    if (mobile === '1') ok('phone: Punch, Clear, both Copy keys and Add are 44px tall', hs.every(x => +x.split(':')[1] >= 44), hs.join(' '));
    noErr('10', A); await A.ctx.close();
  }

  // ---- 11: with no total the h:mm line is one quiet dash, not a black dash and "— min" ----
  {
    const A = await mk({ [HK]: hours({ nBreaks: 1, start: { v: '845', ap: 'am' }, end: { v: '517', ap: 'pm' }, br: [{ min: '30x', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } }, br(), br()] }) });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    const st = () => A.p.evaluate(() => { const c = e => getComputedStyle(document.getElementById(e)); return { hm2: c('hm2').color, unit: c('hm').color, mx: getComputedStyle(document.querySelector('.mx')).visibility, txt: document.getElementById('hm2').textContent }; });
    const x = await st();
    ok('paused total: the h:mm dash is grey like the big one, and "— min" is hidden', x.txt === '—' && x.hm2 === x.unit && x.mx === 'hidden', JSON.stringify(x));
    await A.p.fill('#bmin0', '30');
    const y = await st();
    ok('fixed: the h:mm line is back in ink with its minutes', y.txt === '8:02' && y.hm2 !== y.unit && y.mx === 'visible', JSON.stringify(y));
    noErr('11', A); await A.ctx.close();
  }

  // ---- 12: the keyboard's Enter key says Next while a box follows and Done on the last one ----
  {
    const A = await mk({ [HK]: hours() });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    const hints = () => A.p.$$eval('#form .tin', l => l.map(e => e.id + '=' + e.getAttribute('enterkeyhint')).join(' '));
    ok('no breaks: Start next, End done', (await hints()) === 'startIn=next endIn=done', await hints());
    await A.p.evaluate(() => document.querySelector('#breakCount button[data-n="2"]').click());
    ok('two breaks: only the last break box says done', (await hints()) === 'startIn=next endIn=next bmin0=next bmin1=done', await hints());
    noErr('12', A); await A.ctx.close();
  }

  // ---- 14: a tap on a key below the typing hint lands, though the hint goes when the box loses focus ----
  if (+w < 900) {
    const A = await mk({ [HK]: hours({ start: { v: '845', ap: 'am' }, end: { v: '517', ap: 'pm' } }) });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await A.p.evaluate(() => { window.__clicks = []; document.addEventListener('click', e => window.__clicks.push(e.target.id || e.target.className), true); });
    await A.p.fill('#endIn', '530'); await tap(A.p, '#copyDec'); await A.p.waitForTimeout(100);
    ok('typing in End, then a tap on Copy copies', (await A.p.evaluate(() => window.__clicks.join(','))) === 'copyDec', await A.p.evaluate(() => window.__clicks.join(',')));
    await A.p.waitForTimeout(300);
    ok('and the hint is gone a moment later', await A.p.$eval('#hint', e => getComputedStyle(e).display === 'none'));
    await A.p.focus('#startIn');
    ok('focus in Start shows the hint', await A.p.$eval('#hint', e => getComputedStyle(e).display === 'block'));
    await A.p.keyboard.press('Enter'); await A.p.waitForTimeout(400);
    ok('Enter to End keeps it shown', await A.p.$eval('#hint', e => getComputedStyle(e).display === 'block'));
    noErr('14', A); await A.ctx.close();
  }

  // ---- 13: on the clock, Clear takes a second tap, so a stray tap can't lose the punch-in time ----
  for (const vw of [+w, 320]) {
    const A = await mk({ [HK]: hours() }, { clock: new Date('2026-12-17T08:45:00'), w: vw });
    await A.p.goto(base); await A.p.waitForTimeout(200);
    await tap(A.p, '#punch'); await A.p.clock.runFor(60 * 60e3);
    await tap(A.p, '#clear'); await A.p.waitForTimeout(50);
    ok(vw + 'px: one tap on Clear while punched in asks first', (await T(A.p, '#clear')) === 'Tap again to clear' && (await V(A.p, '#startIn')) === '845' && (await T(A.p, '#punch')) === 'Punch out', await T(A.p, '#clear'));
    const fit = await A.p.evaluate(() => { const r = document.querySelector('#form .result .rhead'), c = document.getElementById('clear').getBoundingClientRect(), f = document.querySelector('#form .result').getBoundingClientRect(); return c.right <= f.right && document.documentElement.scrollWidth <= innerWidth && r.scrollWidth <= r.clientWidth; });
    ok(vw + 'px: the question fits beside the label', fit);
    await A.p.clock.runFor(3500); await A.p.waitForTimeout(50);
    ok(vw + 'px: it times out back to Clear, still on the clock', (await T(A.p, '#clear')) === 'Clear' && (await T(A.p, '#punch')) === 'Punch out');
    await tap(A.p, '#clear'); await tap(A.p, '#clear'); await A.p.waitForTimeout(50);
    ok(vw + 'px: two taps clear and stop the clock', (await V(A.p, '#startIn')) === '' && (await T(A.p, '#punch')) === 'Punch in' && (await T(A.p, '#clear')) === 'Clear');
    // off the clock one tap still clears
    await A.p.fill('#startIn', '900'); await tap(A.p, '#clear'); await A.p.waitForTimeout(50);
    ok(vw + 'px: off the clock one tap clears', (await V(A.p, '#startIn')) === '');
    noErr('13 ' + vw, A); await A.ctx.close();
  }

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
