// Checks for the 2026-12-18 per diem revamp. Each block has a check that fails on a481b4f (the page before it).
// usage: node tests/revamp-perdiem.test.js <base> <w> <h> <mobile 0/1> <scheme>
process.env.TZ = 'America/New_York'; // dates below are wall-clock dates there, like the browser's timezoneId
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const [base = 'http://127.0.0.1:8853/', w = '402', h = '874', mobile = '1', scheme = 'light'] = process.argv.slice(2);
const R = []; const ok = (n, c, i) => R.push((c ? 'PASS ' : 'FAIL ') + n + (i !== undefined ? '  [' + i + ']' : ''));
const PK = 'shift-hours-perdiem-v1';
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'perdiem-fy2027.json'), 'utf8'));
const trip = (st, n, leave = '', back = '', given = {}, ch = null) => ({ [PK]: { sel: { t: 'p', st, n }, ch, leave, back, given }, 'shift-hours-view': 'pd' });
const NOW = new Date('2026-12-17T15:40:00'); // a Thursday in December, FY 2027

(async () => {
  const b = await chromium.launch();
  const mk = async (seed, o = {}) => {
    const ctx = await b.newContext({ viewport: { width: o.w || +w, height: +h }, isMobile: mobile === '1', hasTouch: mobile === '1', colorScheme: scheme, serviceWorkers: 'block', timezoneId: 'America/New_York', permissions: ['clipboard-read', 'clipboard-write'] });
    await ctx.route('**/beacon.min.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    if (o.route) await o.route(ctx);
    if (seed) await ctx.addInitScript(S => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); Object.entries(S).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); } }, seed);
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|Failed to fetch/.test(m.text())) errs.push('console ' + m.text()); });
    await p.clock.install({ time: o.clock || NOW });
    return { ctx, p, errs };
  };
  const open = async (seed, o) => { const X = await mk(seed, o); await X.p.goto(base); if (!o || !o.noWait) await X.p.waitForFunction(() => window.__perdiem && window.__perdiem.core.data, null, { timeout: 15000 }); await X.p.clock.runFor(100); return X; };
  const T = (p, sel) => p.$eval(sel, e => e.textContent.trim());
  const done = async (X, tag) => { ok(tag + ': no page errors', !X.errs.length, X.errs.join(' | ')); await X.ctx.close(); };

  // ---- 1: the trip card sits flush under the rates: a straight hairline, no extra gap ----
  {
    const X = await open(trip('CO', 'Denver', '2027-01-11', '2027-01-15'));
    const c = await X.p.$eval('#pdView .trip2', e => { const s = getComputedStyle(e); return { r: s.borderTopLeftRadius, m: s.marginTop }; });
    ok('trip card hairline is straight and has no gap above it', c.r === '0px' && c.m === '0px', JSON.stringify(c));
    await done(X, '1');
  }

  // ---- 2: a ZIP+4 finds its ZIP however it is written ----
  {
    const X = await open({ 'shift-hours-view': 'pd' });
    for (const q of ['10001-1234', '10001 1234', '100011234']) {
      await X.p.fill('#pdQ', ''); await X.p.type('#pdQ', q); await X.p.clock.runFor(50);
      const s = await X.p.$eval('#pdSug', u => u.hidden ? [] : [...u.querySelectorAll('li[data-i] b')].map(x => x.textContent));
      ok('ZIP+4 "' + q + '" suggests ZIP 10001', s[0] && s[0].startsWith('10001 ') && (await X.p.$eval('#pdErr', e => e.hidden)), s.join(' | '));
    }
    await X.p.keyboard.press('Enter'); await X.p.clock.runFor(50);
    ok('and Enter picks it', /^10001/.test(await T(X.p, '#pdPlace')), await T(X.p, '#pdPlace'));
    await done(X, '2');
  }

  // ---- 3: a state on its own lists that state's biggest places instead of "No U.S. place called" ----
  {
    const X = await open({ 'shift-hours-view': 'pd' });
    for (const [q, want] of [['TX', 'Houston, TX'], ['dc', 'Washington, DC'], ['D.C.', 'Washington, DC']]) {
      await X.p.fill('#pdQ', ''); await X.p.type('#pdQ', q); await X.p.clock.runFor(50);
      const s = await X.p.$eval('#pdSug', u => u.hidden ? [] : [...u.querySelectorAll('li[data-i] b')].map(x => x.textContent));
      ok('"' + q + '" suggests ' + want + ' first', s[0] === want && s.every(x => x.endsWith(want.slice(-2))) && (await X.p.$eval('#pdErr', e => e.hidden)), s.join(' | '));
    }
    // a word that is a state but also starts place names keeps its place matches
    await X.p.fill('#pdQ', ''); await X.p.type('#pdQ', 'texas'); await X.p.clock.runFor(50);
    ok('"texas" still lists places named Texas', /^Texas/.test(await T(X.p, '#pdSug li[data-i="0"] b')), await T(X.p, '#pdSug li[data-i="0"] b'));
    await done(X, '3');
  }

  // ---- 4: the rates say whose they are and for when, in plain words (no chips) ----
  {
    const fileDate = (() => { const m = /(\d\d)-(\d\d)-(\d\d)oconus/.exec(DATA.oconus.source); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[1] - 1] + ' ' + (+m[2]) + ', 20' + m[3]; })();
    let X = await open(trip('CO', 'Denver'));
    let t = await T(X.p, '#pdBadges');
    ok('a GSA area names GSA, the fiscal year and its dates', t.includes('GSA rate for FY 2027 (Oct 1, 2026 to Sep 30, 2027).'), t);
    ok('no chip-style badges in the rates card', !(await X.p.$('#pdRates .badge')));
    await done(X, '4 Denver');
    X = await open(trip('VI', 'St Thomas'));
    t = await T(X.p, '#pdBadges');
    ok('a Defense Department area names the date of its source file (' + fileDate + ')', t.includes('Defense Department rate from its ' + fileDate + ' file.'), t);
    const th = DATA.areas.find(a => a[0] === 'St. Thomas' && a[1] === 'VI')[5].seasons;
    ok('a mid-month season change is said in words, with its rates', t.includes('Changes mid-month on Apr 15 ($' + th[0][2] + ' a night) and Dec 16 ($' + th[1][2] + ' a night)'), t);
    ok('the grid note names the change dates', (await T(X.p, '#pdLnote')) === 'Changes Apr 15, Dec 16', await T(X.p, '#pdLnote'));
    await done(X, '4 St Thomas');
    X = await open(trip('CO', 'Denver'), { clock: new Date('2027-10-05T10:00:00') });
    t = await X.p.$eval('#pdBadges .err', e => e.textContent).catch(() => '');
    ok('after Sep 30, 2027 a sentence says the rates ended and newer ones may apply', /ended Sep 30, 2027\. Newer ones may apply/.test(t), t);
    await done(X, '4 stale');
  }

  // ---- 5: rate-area choice keys say which number is which; the prompt fits same-name towns too ----
  {
    const X = await open(trip('IN', 'Washington'));
    const c = await X.p.$$eval('#pdChoices .choice span', l => l.map(x => x.textContent));
    ok('each choice labels its hotel and M&IE numbers', c.length > 1 && c.every(x => /^\$\d+ hotel\$\d+ M&IE$/.test(x)), c.join(' | '));
    const ind = DATA.areas.findIndex(a => a[0] === 'Indianapolis / Carmel');
    ok('and the numbers are the area\'s own (Dec lodging, M&IE)', c.includes('$' + DATA.areas[ind][4][2] + ' hotel$' + DATA.areas[ind][3] + ' M&IE'), c.join(' | '));
    const pr = await T(X.p, '#pdChoices p');
    ok('the prompt says "is in more than one rate area", not "crosses"', pr === 'Washington, IN is in more than one rate area. Pick where you’ll stay:', pr);
    const help = await X.p.$eval('#pdView details.help', e => e.textContent); // the whole Help: it is split into sections now
    ok('Help says the same', help.includes('a place in more than one rate area (a town across a county line, or several towns with one name) lets you pick') && !/crosses into another/.test(help));
    const cut = await X.p.$$eval('#pdChoices .choice', l => l.filter(e => e.scrollWidth > e.clientWidth + 1).length);
    ok('no choice key overflows', !cut, cut);
    await done(X, '5');
  }

  // ---- 6: a slow or failed rate file still names the remembered place; offline says so; back online retries ----
  {
    let hold; const gate = new Promise(r => { hold = r; });
    let X = await open(trip('CO', 'Denver'), { noWait: true, route: ctx => ctx.route('**/data/perdiem-fy*.json', async r => { await gate; await r.continue(); }) });
    await X.p.waitForFunction(() => /Loading/.test((document.getElementById('pdEmpty') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
    ok('while loading: names the place', (await T(X.p, '#pdEmpty')) === 'Loading the rates for Denver, CO…', await T(X.p, '#pdEmpty'));
    hold(); await X.p.waitForFunction(() => !document.getElementById('pdRates').hidden, null, { timeout: 15000 });
    ok('then the rates show', (await T(X.p, '#pdPlace')) === 'Denver, CO');
    await done(X, '6 slow');
    let fail = true;
    X = await open(trip('CO', 'Denver'), { noWait: true, route: ctx => ctx.route('**/data/perdiem-fy*.json', r => fail ? r.abort() : r.continue()) });
    await X.p.waitForFunction(() => document.getElementById('pdEmpty').classList.contains('err'), null, { timeout: 15000 });
    ok('failed online: names the place and asks to check the connection', /^The rates for Denver, CO didn’t load\. Check your connection/.test(await T(X.p, '#pdEmpty')), await T(X.p, '#pdEmpty'));
    const bh = await X.p.$eval('#pdRetry', e => e.getBoundingClientRect().height);
    ok('Try again is a 44px key', bh >= 44, bh);
    // offline: the browser says so, and coming back online loads the rates without a tap
    await X.ctx.setOffline(true); await X.p.evaluate(() => document.getElementById('pdRetry').click());
    await X.p.waitForFunction(() => /offline/.test(document.getElementById('pdEmpty').textContent), null, { timeout: 15000 }).catch(() => {});
    ok('offline: says the rates are not saved on this device yet', /You’re offline, and the rates for Denver, CO aren’t saved on this device yet/.test(await T(X.p, '#pdEmpty')), await T(X.p, '#pdEmpty'));
    fail = false; await X.ctx.setOffline(false);
    await X.p.waitForFunction(() => !document.getElementById('pdRates').hidden, null, { timeout: 15000 }).catch(() => {});
    ok('back online: the rates load by themselves', (await T(X.p, '#pdPlace')) === 'Denver, CO', await T(X.p, '#pdEmpty'));
    await done(X, '6 failed');
  }

  // ---- 7: a trip past Sep 30, 2027 or before Oct 1, 2026 says why in words and marks that date; long trips too ----
  {
    const X = await open(trip('CO', 'Denver', '2027-09-28', '2027-10-02'));
    const st = async () => ({ note: await T(X.p, '#pdNote'), total: await T(X.p, '#pdTotal'), badB: await X.p.$eval('#pdBack', e => e.classList.contains('bad')), badA: await X.p.$eval('#pdLeave', e => e.classList.contains('bad')), copy: await X.p.$eval('#pdCopy', e => e.disabled) });
    let s = await st();
    ok('crossing Oct 1, 2027: says the next year\'s rates are not here, prices nothing', s.note === 'Rates from Oct 1, 2027 on (FY 2028) aren’t in this lookup yet, so the trip must end by Sep 30, 2027.' && s.total === '$0.00' && s.copy && s.badB && !s.badA, JSON.stringify(s));
    const setD = (id, v) => X.p.$eval(id, (e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    await setD('#pdLeave', '2026-09-29'); await setD('#pdBack', '2026-10-02'); s = await st();
    ok('starting before Oct 1, 2026: says so and marks Leave', s.note === 'This lookup has FY 2027 rates only, so the trip must start on or after Oct 1, 2026.' && s.badA && !s.badB, JSON.stringify(s));
    await setD('#pdLeave', '2027-01-01'); await setD('#pdBack', '2027-01-31'); s = await st();
    ok('31 days: says why there is no total', /^Stays over 30 days often follow different rules/.test(s.note) && !s.badA && !s.badB, JSON.stringify(s));
    await setD('#pdBack', '2027-01-30'); s = await st();
    ok('30 days: priced', s.total !== '$0.00' && !s.copy, JSON.stringify(s));
    await done(X, '7');
  }

  // ---- 8: meal keys are 44px keycaps, and nothing in a day row spills or clips (375px and up keep one line a day) ----
  for (const vw of [+w, ...(mobile === '1' ? [375, 360] : [])]) {
    const X = await open(trip('AK', 'Seward', '2027-05-30', '2027-06-01', { '2027-05-31': [true, true, true] }), { w: vw });
    await X.p.evaluate(() => document.fonts.ready);
    const r = await X.p.evaluate(() => {
      const chips = [...document.querySelectorAll('#pdRows .mchip')].map(c => c.getBoundingClientRect());
      const spill = [...document.querySelectorAll('#pdRows .drow > * > *')].filter(e => { const a = e.getBoundingClientRect(), c = e.parentElement.getBoundingClientRect(); return a.left < c.left - 0.5 || a.right > c.right + 0.5; }).map(e => e.textContent);
      const clip = [...document.querySelectorAll('#pdRows .dday b, #pdRows .dday span, #pdRows .dmie b, #pdRows .dmie span')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
      const row = document.querySelector('#pdRows .drow'), day = row.querySelector('.dday').getBoundingClientRect(), meal = row.querySelector('.dmeals').getBoundingClientRect();
      return { min: Math.min(...chips.map(c => Math.min(c.width, c.height))), spill, clip, oneLine: day.top < meal.bottom && meal.top < day.bottom };
    });
    ok(vw + 'px: meal keys are at least 44px', r.min >= 44, r.min);
    ok(vw + 'px: no spilled or clipped day-row text (Seward, $141.75 travel days)', !r.spill.length && !r.clip.length, JSON.stringify(r));
    ok(vw + 'px: ' + (vw >= 375 ? 'date on the same line as the keys' : 'date on its own line'), r.oneLine === vw >= 375, JSON.stringify(r.oneLine));
    await done(X, '8 ' + vw);
  }

  // ---- 9: Copy puts the trip total on the clipboard as a plain number a form's number box accepts ----
  {
    const X = await open(trip('CO', 'Denver', '2027-01-11', '2027-01-15'));
    ok('the page shows $1,094.00', (await T(X.p, '#pdTotal')) === '$1,094.00', await T(X.p, '#pdTotal'));
    await X.p.click('#pdCopy'); await X.p.waitForFunction(() => document.getElementById('pdCopy').textContent === 'Copied', null, { timeout: 5000 }).catch(() => {});
    const c = await X.p.evaluate(() => navigator.clipboard.readText());
    ok('Copy puts 1094.00 on the clipboard (no comma)', c === '1094.00', c);
    await done(X, '9');
  }

  // ---- 10: Copy day by day puts a plain-text line a day on the clipboard, matching the table ----
  {
    const X = await open(trip('VI', 'St Thomas', '2026-12-14', '2026-12-18', { '2026-12-15': [true, false, true], '2026-12-16': [true, true, true] }));
    const btn = await X.p.$('#pdCopyDays');
    ok('a Copy day by day key is there', !!btn && (await T(X.p, '#pdCopyDays')) === 'Copy day by day');
    await X.p.click('#pdCopyDays'); await X.p.waitForFunction(() => document.getElementById('pdCopyDays').textContent === 'Copied', null, { timeout: 5000 }).catch(() => {});
    const c = (await X.p.evaluate(() => navigator.clipboard.readText())).split('\n');
    const r = await X.p.evaluate(() => { const r = window.__perdiem.compute(); return { n: r.n, total: r.total, hotel: r.hotel, mie: r.days.map(d => d.mie), hotels: r.days.map(d => d.hotel) }; });
    const usd = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    ok('first line names the place, rate area and source file', /^Per diem: St Thomas, VI \(St\. Thomas, VI rate area; Defense Department rate, Nov 1, 2026 file\)$/.test(c[0]), c[0]);
    ok('one tab-separated line a day, with the year', c.length === r.n + 2 && c[1] === 'Mon Dec 14, 2026\tHotel ' + usd(r.hotels[0]) + '\tM&IE ' + usd(r.mie[0]) + '\t75% day', c[1]);
    ok('meals given are named on their day', c[2].endsWith('\tFull day, breakfast and dinner given') && c[3].endsWith('\tFull day, breakfast, lunch and dinner given'), c[2] + ' / ' + c[3]);
    ok('the last day has no hotel', c[5].startsWith('Fri Dec 18, 2026\tNo hotel\t'), c[5]);
    ok('the total line adds up to the page\'s total', c[6] === 'Total ' + usd(r.total) + ' (hotel ' + usd(r.hotel) + ', M&IE ' + usd(r.total - r.hotel) + ')' && usd(r.total) === await T(X.p, '#pdTotal'), c[6]);
    await X.p.clock.runFor(1600);
    ok('the key reads Copy day by day again', (await T(X.p, '#pdCopyDays')) === 'Copy day by day', await T(X.p, '#pdCopyDays'));
    await done(X, '10');
  }

  // ---- 11: the suggestion list: one highlighted row, a spoken count, arrows and Enter, a tap outside closes it ----
  {
    const X = await open({ 'shift-hours-view': 'pd' });
    await X.p.click('#pdQ'); await X.p.type('#pdQ', 'denver'); await X.p.clock.runFor(50);
    ok('a screen reader hears the count and how to pick', (await T(X.p, '#pdSugSt')) === '8 places. Up and down arrows to choose, Enter to pick.', await T(X.p, '#pdSugSt'));
    const box = await X.p.$eval('#pdSug', u => [u.scrollHeight, u.clientHeight]);
    ok('eight places fit without a scrollbar', box[0] <= box[1], box.join('/'));
    await X.p.keyboard.press('ArrowDown'); await X.p.keyboard.press('ArrowDown');
    const sel = await X.p.evaluate(() => ({ ad: document.getElementById('pdQ').getAttribute('aria-activedescendant'), on: [...document.querySelectorAll('#pdSug li[aria-selected="true"]')].map(l => l.id) }));
    ok('arrows move the one active row', sel.ad === 'pdSg2' && sel.on.join() === 'pdSg2', JSON.stringify(sel));
    if (mobile !== '1') {
      await X.p.hover('#pdSg4');
      const on = await X.p.$$eval('#pdSug li[aria-selected="true"]', l => l.map(x => x.id));
      const bg = await X.p.$eval('#pdSg2', e => getComputedStyle(e).backgroundColor) === 'rgba(0, 0, 0, 0)'; // the row the arrows left is plain again
      ok('the pointer moves the highlight instead of adding a second one', on.join() === 'pdSg4' && bg, on.join());
      await X.p.keyboard.press('ArrowUp');
    } else ok('(phone) no hover highlight to check', true);
    const want = await X.p.$eval('#pdSug li[aria-selected="true"] b', e => e.textContent);
    await X.p.keyboard.press('Enter'); await X.p.clock.runFor(50);
    ok('Enter picks the active row', (await T(X.p, '#pdPlace')) === want && await X.p.$eval('#pdSug', u => u.hidden), want + ' / ' + await T(X.p, '#pdPlace'));
    ok('and the count is cleared', (await T(X.p, '#pdSugSt')) === '');
    // a tap outside the box closes the list at once, even if the box keeps focus
    await X.p.focus('#pdQ'); await X.p.type('#pdQ', 'aus'); await X.p.clock.runFor(50);
    await X.p.evaluate(() => { document.getElementById('pdQ').addEventListener('blur', e => e.target.focus(), { once: true }); document.querySelector('#pdView .place').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    ok('a tap outside closes the list', await X.p.$eval('#pdSug', u => u.hidden));
    await done(X, '11');
  }

  // ---- 12: picking the same place again keeps its rate-area choice; another place starts fresh ----
  {
    const aus = DATA.areas.findIndex(a => a[0] === 'Austin' && a[1] === 'TX');
    const X = await open(trip('TX', 'Austin', '2027-01-11', '2027-01-13', {}, aus));
    ok('the saved Austin choice shows', !(await X.p.$eval('#pdNums', e => e.hidden)), await T(X.p, '#pdCty'));
    const pick = async q => { await X.p.fill('#pdQ', ''); await X.p.type('#pdQ', q); await X.p.clock.runFor(50); await X.p.keyboard.press('Enter'); await X.p.clock.runFor(50); };
    await pick('Austin, TX');
    ok('Austin picked again keeps the choice and the trip total', !(await X.p.$eval('#pdNums', e => e.hidden)) && (await X.p.evaluate(() => window.__perdiem.S.ch)) === aus && (await T(X.p, '#pdTotal')) !== '$0.00', await T(X.p, '#pdTotal'));
    await pick('Fort Worth, TX');
    ok('another place in several areas asks again', (await X.p.$eval('#pdNums', e => e.hidden)) && (await X.p.evaluate(() => window.__perdiem.S.ch)) === null);
    await done(X, '12');
  }

  // ---- 13: trip totals match an independent reference built from the data file and HANDOFF's rules ----
  // (75% M&IE on the first and last day and on a same-day trip; meals given come off but the day keeps its incidentals;
  //  lodging for each night and M&IE for each day are the rate on that date: GSA by month, Defense Department by season)
  {
    const ref = (ai, leave, back, given) => {
      const A = DATA.areas[ai], X = A[5] || {}, d0 = new Date(leave + 'T12:00:00'), n = Math.round((new Date(back + 'T12:00:00') - d0) / 864e5) + 1;
      let total = 0;
      for (let i = 0; i < n; i++) {
        const d = new Date(d0.getTime() + i * 864e5), mo = d.getMonth(), fi = (mo + 3) % 12, md = (mo + 1) * 100 + d.getDate();
        let L = A[4][fi], M = X.mie ? X.mie[fi] : A[3];
        for (const [f, t, l, m] of X.seasons || []) { const a = +f.replace('/', ''), z = +t.replace('/', ''); if (a <= z ? md >= a && md <= z : md >= a || md <= z) { L = l; M = m; break; } }
        const sp = DATA.mie[M], key = d.toISOString().slice(0, 10), g = given[key] || [];
        const base = n === 1 || i === 0 || i === n - 1 ? M * 0.75 : M;
        const meals = [0, 1, 2].reduce((s, j) => s + (g[j] ? sp[j] : 0), 0);
        total += (i < n - 1 ? L : 0) + (meals ? Math.max(sp[3], base - meals) : base);
      }
      return Math.round(total * 100) / 100;
    };
    const idx = (n, st) => DATA.areas.findIndex(a => a[0] === n && a[1] === st);
    const cases = [
      ['CO', 'Denver', idx('Denver / Aurora', 'CO'), '2026-10-29', '2026-11-03', { '2026-10-31': [true, true, true], '2026-11-03': [false, true, true] }], // GSA month change
      ['VI', 'St Thomas', idx('St. Thomas', 'VI'), '2026-12-13', '2026-12-19', { '2026-12-13': [true, true, true] }], // DoD season change Dec 16
      ['AK', 'Fairbanks', idx('Fairbanks', 'AK'), '2027-04-14', '2027-04-18', {}], // DoD season change Apr 16
      ['AK', 'Seward', idx('Seward', 'AK'), '2027-03-02', '2027-03-02', { '2027-03-02': [true, false, false] }], // same-day trip
      ['NE', 'Monowi', 0, '2027-09-01', '2027-09-30', { '2027-09-15': [false, false, true] }], // standard rate, 30 days, ends Sep 30
    ];
    for (const [st, n, ai, leave, back, given] of cases) {
      const X = await open(trip(st, n, leave, back, given));
      const r = await X.p.evaluate(() => { const r = window.__perdiem.compute(); return r.err ? r : { total: r.total }; });
      const want = ref(ai, leave, back, given), shown = await T(X.p, '#pdTotal');
      ok(n + ' ' + leave + ' to ' + back + ': page total matches the reference ($' + want.toFixed(2) + ')', !r.err && Math.abs(r.total - want) < 0.005 && shown === '$' + want.toLocaleString('en-US', { minimumFractionDigits: 2 }), JSON.stringify(r) + ' shown ' + shown + ' area ' + ai);
      await X.ctx.close();
    }
  }

  // ---- 14: a screen reader hears the new trip total (or why there is none) when a tap changes it ----
  {
    const X = await open(trip('CO', 'Denver', '2027-01-11', '2027-01-15'));
    ok('nothing is spoken on load', (await T(X.p, '#pdTripSt')) === '', await T(X.p, '#pdTripSt'));
    await X.p.click('#pdRows .mchip[data-j="0"]'); await X.p.clock.runFor(50);
    ok('a meal tap speaks the new total', (await T(X.p, '#pdTripSt')) === 'Trip total ' + (await T(X.p, '#pdTotal')) + '.', await T(X.p, '#pdTripSt'));
    await X.p.$eval('#pdBack', e => { e.value = '2027-01-09'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    ok('a Return before Leave speaks why there is no total', (await T(X.p, '#pdTripSt')) === 'The return day is before the day you leave.', await T(X.p, '#pdTripSt'));
    await done(X, '14');
  }

  // ---- 15: a trip across a month or season change shows the nights at each rate, not "by month" ----
  {
    for (const [st, n, leave, back, want] of [['CO', 'Denver', '2026-10-29', '2026-11-03', '3 × $227 + 2 × $170'], ['VI', 'St Thomas', '2026-12-14', '2026-12-18', '2 × $324 + 2 × $414'], ['CO', 'Denver', '2027-01-11', '2027-01-15', '4 nights × $170']]) {
      const X = await open(trip(st, n, leave, back));
      const d = (await X.p.$eval('#pdBreak dd', e => e.textContent)).replace(/\u00a0/g, ' ');
      ok(n + ' ' + leave + ': Lodging reads "' + want + '"', d === want, d);
      await X.ctx.close();
    }
  }

  await b.close();
  console.log(R.join('\n')); const f = R.filter(x => x.startsWith('FAIL')).length; console.log(f ? 'FAILS: ' + f : 'ALL PASSED'); process.exit(f ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH', e); process.exit(2); });
