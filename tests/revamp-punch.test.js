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

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
