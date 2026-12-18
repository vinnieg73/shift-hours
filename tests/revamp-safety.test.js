// Offline and backup safety (revamp 2026-12-18): saved data from every earlier page, backups and move links, failures said in words.
// usage: node tests/revamp-safety.test.js <base> <w> <h> <mobile 0/1> <scheme>
// Block 1 runs the page's own earlier versions (git show <commit>:index.html), so it needs the full clone.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const path = require('path');
const [base = 'http://127.0.0.1:8855/', w = '402', h = '874', mobile = '1', scheme = 'light'] = process.argv.slice(2);
const R = []; const ok = (n, c, i) => R.push((c ? 'PASS ' : 'FAIL ') + n + (i !== undefined ? '  [' + i + ']' : ''));
const HK = 'shift-hours-v1', PK = 'shift-hours-perdiem-v1', VK = 'shift-hours-view';
const repo = path.join(__dirname, '..');
const oldPage = c => execFileSync('git', ['show', c + ':index.html'], { cwd: repo, maxBuffer: 1 << 24 }).toString();
const blankBr = () => ({ min: '', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } });
const day = (s, e, brk, sap = 'am', eap = 'pm') => ({ s: { v: s, ap: sap }, e: { v: e, ap: eap }, brk });
// every leaf of a stored object, as "path=value", to check that nothing an earlier page saved is lost
const leaves = (o, p = '', out = {}) => { if (o && typeof o === 'object') Object.keys(o).forEach(k => leaves(o[k], p ? p + '.' + k : k, out)); else out[p] = o; return out; };
const lost = (was, now, skip = []) => { const a = leaves(was), b = leaves(now); return Object.keys(a).filter(k => !skip.some(s => k === s || k.startsWith(s + '.')) && !(a[k] == null && (b[k] === '' || b[k] === undefined)) && String(a[k]) !== String(b[k])).map(k => k + ': ' + a[k] + ' -> ' + b[k]); };

(async () => {
  const b = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await b.newContext({ viewport: { width: o.w || +w, height: +h }, isMobile: mobile === '1', hasTouch: mobile === '1', colorScheme: scheme, serviceWorkers: o.sw ? 'allow' : 'block', acceptDownloads: true });
    await ctx.route(/\/blank\.html$/, r => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
    await ctx.route('**/beacon.min.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    const p = await ctx.newPage(); const errs = [];
    const watch = pg => { pg.on('pageerror', e => errs.push('pageerror ' + e.message)); pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errs.push('console ' + m.text()); }); };
    watch(p); ctx.on('page', watch);
    return { ctx, p, errs };
  };
  const T = (p, sel) => p.$eval(sel, e => e.textContent.trim());
  const stored = (p, k) => p.evaluate(k => JSON.parse(localStorage.getItem(k)), k);
  // seeds from an empty page of the same origin, so no page is open to write its own state over the seed
  const seed = async (p, kv) => { await p.goto(base + 'blank.html'); await p.evaluate(kv => { localStorage.clear(); Object.entries(kv).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))); }, kv); };
  const waitIn = p => p.waitForFunction(() => !document.getElementById('inPanel').hidden, null, { timeout: 8000 });
  const replace = async p => { await waitIn(p); await Promise.all([p.waitForNavigation({ waitUntil: 'load' }), p.click('#inYes')]); await p.waitForTimeout(400); };

  // ---- 1: what every earlier page saved still opens, restores and moves with nothing lost ----
  {
    const A = await mk(); const old = {};
    // each old page is served from the same origin (so it shares this storage) under its own name
    await A.ctx.route(/\/old-[0-9a-f]+\.html$/, r => { const c = /old-([0-9a-f]+)\.html/.exec(r.request().url())[1]; r.fulfill({ status: 200, contentType: 'text/html', body: old[c] || (old[c] = oldPage(c)) }); });
    const now = Date.now();
    const pd = { sel: { t: 'p', st: 'WA', n: 'Seattle' }, ch: null, leave: '2026-11-09', back: '2026-11-12', given: { '2026-11-10': ['B'] } };
    const eras = [
      // commit, what it was, the state as that page would have it, fields that change on purpose
      ['19775d9', 'first page, no week, dots meant 9:30', { fmt: '12', nBreaks: 1, breakMode: 'time', round: 15, roundBreaks: 0, start: { v: '9.30', ap: 'am' }, end: { v: '5.45', ap: 'pm' }, br: [{ min: '30', s: { v: '12.15', ap: 'pm' }, e: { v: '1245', ap: 'pm' } }, blankBr(), blankBr()] }, { 'start.v': '9:30', 'end.v': '5:45', 'br.0.s.v': '12:15' }],
      ['ac28313', '24-hour, no week', { fmt: '24', nBreaks: 2, breakMode: 'min', round: 6, roundBreaks: 1, start: { v: '07.05', ap: 'am' }, end: { v: '1730', ap: 'pm' }, br: [{ min: '20', s: { v: '1200', ap: 'pm' }, e: { v: '1230', ap: 'pm' } }, { min: '10', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } }, blankBr()] }, { 'start.v': '07:05' }],
      ['d70ac9c', 'decimal input and the week', { fmt: '12', nBreaks: 1, breakMode: 'min', round: 5, roundBreaks: 1, start: { v: '9.5', ap: 'am' }, end: { v: '6', ap: 'pm' }, br: [{ min: '45', s: { v: '1200', ap: 'pm' }, e: { v: '1230', ap: 'pm' } }, blankBr(), blankBr()], week: [day('700', '330', '30'), day('6.75', '3.25', ''), day('', '', ''), day('845', '517', '15'), day('', '', ''), day('', '', ''), day('900', '100', '')] }, {}],
      ['a87b8fc', 'live punch', { fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '845', ap: 'am' }, end: { v: '1000', ap: 'am' }, br: [blankBr(), blankBr(), blankBr()], week: [day('700', '330', '30'), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')], live: true, liveAt: now - 2 * 3600e3 }, { 'end.v': null, 'end.ap': null }],
      ['80f221d', 'clock-change fields', { fmt: '24', nBreaks: 3, breakMode: 'time', round: 0, roundBreaks: 1, start: { v: '2200', ap: 'pm' }, end: { v: '0630', ap: 'am' }, br: [{ min: '', s: { v: '0100', ap: 'am' }, e: { v: '0130', ap: 'am' } }, { min: '', s: { v: '0300', ap: 'am' }, e: { v: '0315', ap: 'am' } }, { min: '', s: { v: '0500', ap: 'am' }, e: { v: '0510', ap: 'am' } }], week: [day('2200', '0630', '30', 'pm', 'am'), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')], live: false, liveAt: now - 9 * 3600e3, outAt: now - 3600e3 }, {}],
      ['30f88ae', 'first backup and move code', { fmt: '12', nBreaks: 2, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '700', ap: 'am' }, end: { v: '330', ap: 'pm' }, br: [{ min: '30', s: { v: '1200', ap: 'pm' }, e: { v: '1230', ap: 'pm' } }, { min: '15', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } }, blankBr()], week: [day('', '', ''), day('700', '330', '30'), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('1000', '200', '')], live: false, liveAt: 0 }, {}],
      ['2fae50d', 'side key for clock changes', { fmt: '12', nBreaks: 0, breakMode: 'min', round: 6, roundBreaks: 1, start: { v: '1000', ap: 'pm' }, end: { v: '630', ap: 'am' }, br: [blankBr(), blankBr(), blankBr()], week: [day('1000', '630', '', 'pm', 'am'), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')], live: false, liveAt: now - 9 * 3600e3, outAt: now - 3600e3 }, {}],
      ['d03a752', 'last page before the revamp', { fmt: '12', nBreaks: 1, breakMode: 'min', round: 15, roundBreaks: 0, start: { v: '', ap: 'am' }, end: { v: '', ap: 'pm' }, br: [{ min: '30', s: { v: '', ap: 'pm' }, e: { v: '', ap: 'pm' } }, blankBr(), blankBr()], week: [day('700', '330', '30'), day('730', '415', '45'), day('', '', ''), day('', '', ''), day('', '', ''), day('600', '200', ''), day('', '', '')], live: false, liveAt: 0, outAt: 0 }, {}]
    ];
    eras.find(e => e[0] === 'd03a752')[2].week[1].adj = -60; eras.find(e => e[0] === '80f221d')[2].week[0].adj = 60; eras.find(e => e[0] === '2fae50d')[2].week[0].adj = 60;
    for (const [c, what, state, changed] of eras.filter(e => !process.env.ERA || e[0] === process.env.ERA)) {
      // the earlier page reads this state and saves it in its own shape
      await seed(A.p, { [HK]: state, [PK]: pd, [VK]: 'hr' });
      await A.p.goto(base + 'old-' + c + '.html'); await A.p.waitForTimeout(700);
      await A.p.evaluate(() => dispatchEvent(new Event('pagehide')));
      const theirs = await stored(A.p, HK);
      const skip = Object.keys(changed);
      // and today's page opens it
      await A.p.goto(base); await A.p.waitForTimeout(400);
      const S = await A.p.evaluate(() => JSON.parse(JSON.stringify(window.__hours.S)));
      const miss = lost(theirs, S, skip), moved = skip.filter(k => changed[k] != null && leaves(S)[k] !== changed[k]);
      ok('1 ' + c + ' (' + what + '): today\'s page opens its save with nothing lost', theirs && !miss.length && !moved.length, miss.concat(moved.map(k => k + ' is ' + leaves(S)[k])).join('; ') || Object.keys(leaves(theirs)).length + ' fields');
      // the earlier page's backup file and move link (pages from 30f88ae on have them)
      const hasBk = await A.p.goto(base + 'old-' + c + '.html').then(() => A.p.waitForTimeout(500)).then(() => A.p.evaluate(() => !!window.__backup));
      if (!hasBk) continue;
      const made = await A.p.evaluate(async () => { const b = window.__backup.bundle(); return { file: JSON.stringify(b, null, 1), link: await window.__backup.encode(b), hours: b.hours }; });
      for (const how of ['file', 'link']) {
        await seed(A.p, { [HK]: eras[2][2] }); await A.p.goto(base); await A.p.waitForTimeout(300);
        if (how === 'file') await A.p.setInputFiles('#bkFile', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(made.file) });
        else await A.p.goto(base + '#move=' + made.link);
        await replace(A.p);
        const S2 = await A.p.evaluate(() => JSON.parse(JSON.stringify(window.__hours.S))), P2 = await stored(A.p, PK);
        // the 80f221d page left the punch moments out of a link when not punched in (fixed in 27a85f0)
        const miss2 = lost(made.hours, S2, skip.concat(how === 'link' && c === '80f221d' ? ['liveAt', 'outAt'] : [])).concat(lost(pd, P2));
        ok('1 ' + c + ': its ' + (how === 'file' ? 'backup file' : 'move link') + ' restores with nothing lost', !miss2.length, miss2.join('; '));
      }
    }
    // a backup made today restores to the very same state, and so does a move link
    await seed(A.p, { [HK]: eras.find(e => e[0] === '80f221d')[2], [PK]: pd, [VK]: 'mo' }); await A.p.goto(base); await A.p.waitForTimeout(400);
    // compared as the page reads them: the link leaves out empty per diem fields, which read back the same
    const read = () => ({ S: JSON.parse(JSON.stringify(window.__hours.S)), P: JSON.parse(JSON.stringify(window.__perdiem.S)), V: localStorage.getItem('shift-hours-view') });
    const mine = await A.p.evaluate(async read => { const b = window.__backup.bundle(); return { b, link: await window.__backup.encode(b), now: eval('(' + read + ')')() }; }, read.toString());
    for (const how of ['file', 'link']) {
      await seed(A.p, {}); await A.p.goto(base); await A.p.waitForTimeout(300);
      if (how === 'file') await A.p.setInputFiles('#bkFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mine.b, null, 1)) });
      else await A.p.goto(base + '#move=' + mine.link);
      await replace(A.p);
      const again = await A.p.evaluate(read => eval('(' + read + ')')(), read.toString());
      ok('1 today\'s ' + how + ' round-trips: same hours, same per diem, same view', JSON.stringify(again) === JSON.stringify(mine.now) && again.V === 'mo', JSON.stringify(lost(mine.now, again).concat(lost(again, mine.now))));
    }
    ok('1: no page errors on today\'s page', !A.errs.filter(e => !/old-/.test(e)).length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 2: a restore is all or nothing, and the page it replaces can't save over it while it reloads ----
  {
    const A = await mk();
    const mineH = { fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '800', ap: 'am' }, end: { v: '400', ap: 'pm' }, live: false, liveAt: 0, outAt: 0, br: [blankBr(), blankBr(), blankBr()], week: [day('800', '400', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')] };
    const theirsH = JSON.parse(JSON.stringify(mineH)); theirsH.start.v = '615'; theirsH.week[2] = day('615', '245', '30');
    const minePD = { sel: { t: 'z', z: '98101' }, ch: null, leave: '', back: '', given: {} }, theirPD = { sel: { t: 'p', st: 'WA', n: 'Seattle' }, ch: null, leave: '2026-11-09', back: '2026-11-12', given: {} };
    const file = { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'shift-hours', v: 1, saved: '2026-12-01T10:00:00.000Z', hours: theirsH, perdiem: theirPD, view: 'hr' })) };
    // the per diem part won't fit: nothing at all may change
    await seed(A.p, { [HK]: mineH, [PK]: minePD }); await A.p.goto(base); await A.p.waitForTimeout(400);
    await A.p.evaluate(PK => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === PK && /Seattle/.test(v)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; }, PK);
    await A.p.setInputFiles('#bkFile', file); await waitIn(A.p); await A.p.click('#inYes'); await A.p.waitForTimeout(400);
    const half = await A.p.evaluate(([HK, PK]) => ({ h: JSON.parse(localStorage.getItem(HK)).start.v, p: JSON.parse(localStorage.getItem(PK)).sel.z, msg: document.getElementById('dataMsg').textContent }), [HK, PK]);
    ok('2 a restore that can\'t be written in full changes nothing', half.h === '800' && half.p === '98101', JSON.stringify(half));
    ok('2 and says so in plain words', /Nothing was changed/.test(half.msg), half.msg);
    // the page being replaced is still running while the new one loads (a slow network): an edit or a tick then must not land
    await A.p.goto(base); await A.p.waitForTimeout(300);
    const top = u => u.href === base; let slow = true; await A.ctx.route(top, async r => { if (slow) { slow = false; await new Promise(res => setTimeout(res, 1500)); } r.continue(); });
    await A.p.setInputFiles('#bkFile', file); await waitIn(A.p);
    // a timer in the old page fires while the new one is on its way, like the punch clock's half-minute tick
    await A.p.evaluate(() => setTimeout(() => { const i = document.getElementById('startIn'); i.value = '1111'; i.dispatchEvent(new Event('input', { bubbles: true })); window.__hours.flush(); dispatchEvent(new Event('pagehide')); localStorage.setItem('ran', '1'); }, 300));
    const nav = A.p.waitForNavigation({ waitUntil: 'load', timeout: 10000 });
    await A.p.click('#inYes');
    await nav; await A.p.waitForTimeout(400);
    const after = await A.p.evaluate(HK => ({ ran: localStorage.getItem('ran'), box: document.getElementById('startIn').value, stored: JSON.parse(localStorage.getItem(HK)).start.v, w2: document.getElementById('w2s').value }), HK);
    ok('2 the restored week is what the reloaded page shows and keeps', after.ran && after.box === '615' && after.stored === '615' && after.w2 === '615', JSON.stringify(after));
    await A.ctx.unroute(top);
    ok('2: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 3: after Replace, the reloaded page says what came in, on the Hours view ----
  {
    const A = await mk();
    const H = { fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '', ap: 'am' }, end: { v: '', ap: 'pm' }, live: false, liveAt: 0, outAt: 0, br: [blankBr(), blankBr(), blankBr()], week: [day('700', '330', '30'), day('700', '330', '30'), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')] };
    const bk = { app: 'shift-hours', v: 1, saved: '2026-12-01T15:00:00.000Z', hours: H, perdiem: { sel: { t: 'p', st: 'WA', n: 'Seattle' }, ch: null, leave: '', back: '', given: {} }, view: 'mo' };
    await seed(A.p, {}); await A.p.goto(base); await A.p.waitForTimeout(300);
    await A.p.setInputFiles('#bkFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bk)) });
    await replace(A.p);
    const m = await T(A.p, '#dataMsg');
    ok('3 the page says the backup was restored, and what was in it', /^Restored from the backup file: 2 days filled in the week, per diem for Seattle, WA, saved Dec 1 at /.test(m) && !(await A.p.$eval('#dataMsg', e => e.hidden || e.classList.contains('bad'))), m);
    ok('3 it shows on the Hours view, and the restored view is kept for next time', await A.p.evaluate(() => !document.getElementById('hrView').hidden && localStorage.getItem('shift-hours-view') === 'mo'));
    await A.p.reload(); await A.p.waitForTimeout(300);
    ok('3 a later reload does not say it again', await A.p.$eval('#dataMsg', e => e.hidden) && await A.p.evaluate(() => !document.getElementById('moView').hidden));
    const link = await A.p.evaluate(async () => window.__backup.encode(window.__backup.bundle()));
    await seed(A.p, {}); await A.p.goto(base); await A.p.waitForTimeout(300);
    await A.p.goto(base + '#move=' + link); await replace(A.p);
    ok('3 a move link says it moved in', /^Moved in from the other device: 2 days filled/.test(await T(A.p, '#dataMsg')), await T(A.p, '#dataMsg'));
    ok('3: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 4: saved hours that break the page are set aside, offered back, and never overwritten by a second break ----
  {
    const A = await mk();
    // the first build() of a page load throws when the test asks for it (a stand-in for a bug that some saved state trips)
    await A.ctx.addInitScript(() => { if (sessionStorage.getItem('breakOnce')) { sessionStorage.removeItem('breakOnce'); const rw = Element.prototype.replaceWith; Element.prototype.replaceWith = function (...a) { Element.prototype.replaceWith = rw; throw new Error('test: build broke'); }; } });
    A.errs.length = 0;
    const X = { fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '845', ap: 'am' }, end: { v: '517', ap: 'pm' }, live: false, liveAt: 0, outAt: 0, br: [blankBr(), blankBr(), blankBr()], week: [day('700', '330', '30'), day('700', '330', '30'), day('700', '330', '30'), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')] };
    const Y = JSON.parse(JSON.stringify(X)); Y.week[4] = day('900', '500', ''); Y.start.v = '930';
    const breakOn = async st => { await seed(A.p, st); await A.p.evaluate(() => sessionStorage.setItem('breakOnce', '1')); await A.p.goto(base); await A.p.waitForTimeout(500); };
    await breakOn({ [HK]: X });
    const one = await A.p.evaluate(([HK]) => ({ kept: JSON.parse(localStorage.getItem(HK + '-backup')).start.v, start: document.getElementById('startIn').value, now: JSON.parse(localStorage.getItem(HK)).week[0].s.v, panel: !document.getElementById('keptPanel').hidden && document.getElementById('keptText').textContent }), [HK]);
    ok('4 the hours that broke the page are set aside, and the page starts blank (no example times as real ones)', one.kept === '845' && one.start === '' && one.now === '', JSON.stringify(one));
    ok('4 the card says a copy was kept, and what is in it', /^A copy was kept\. The page could not open these saved hours.*: 3 days filled in the week, a shift in the calculator\.$/.test(one.panel), one.panel);
    await A.p.screenshot({ path: path.join(process.env.SHOTS || require('os').tmpdir(), `kept-${w}-${scheme}.png`), fullPage: true });
    // save it as a file: a normal backup that Restore takes
    const [dl] = await Promise.all([A.p.waitForEvent('download', { timeout: 8000 }), A.p.click('#keptSave')]);
    const got = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
    ok('4 Save as file gives a backup file with those hours', got.app === 'shift-hours' && got.hours.week[2].s.v === '700' && /^shift-hours-kept-copy-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
    // a second break, with other hours, while the first copy waits: the first copy stays and the new hours are not saved over
    await A.p.evaluate(([HK, Y]) => localStorage.setItem(HK, JSON.stringify(Y)), [HK, Y]);
    await A.p.evaluate(() => sessionStorage.setItem('breakOnce', '1')); await A.p.reload(); await A.p.waitForTimeout(400);
    await A.p.fill('#startIn', '1000'); await A.p.waitForTimeout(400); await A.p.evaluate(() => dispatchEvent(new Event('pagehide')));
    const two = await A.p.evaluate(([HK]) => ({ kept: JSON.parse(localStorage.getItem(HK + '-backup')).start.v, now: JSON.parse(localStorage.getItem(HK)).start.v, msg: document.getElementById('dataMsg').textContent }), [HK]);
    ok('4 a second break keeps the first copy and leaves the newer hours as they were', two.kept === '845' && two.now === '930', JSON.stringify(two));
    ok('4 and says changes are not being saved', /not saving your changes/.test(two.msg), two.msg);
    // put back: asks first, then the copy is the saved hours again and the copy is gone
    await A.p.click('#keptBack'); await waitIn(A.p);
    const ask = await T(A.p, '#inText');
    ok('4 Put back asks first and says what it replaces', /^The kept copy is ready: 3 days filled in the week, a shift in the calculator\. It replaces this device’s 4 days filled in the week and the shift in the calculator\. Replace what is on this device\?$/.test(ask), ask);
    await replace(A.p);
    const back = await A.p.evaluate(([HK]) => ({ kept: localStorage.getItem(HK + '-backup'), w2: document.getElementById('w2s').value, start: document.getElementById('startIn').value, msg: document.getElementById('dataMsg').textContent, panel: document.getElementById('keptPanel').hidden }), [HK]);
    ok('4 after Put back the hours are back and the copy is gone', back.kept === null && back.w2 === '700' && back.start === '845' && back.panel && /^Put back: 3 days/.test(back.msg), JSON.stringify(back));
    // delete: two taps
    await A.p.evaluate(([HK, X]) => localStorage.setItem(HK + '-backup', JSON.stringify(X)), [HK, X]); await A.p.reload(); await A.p.waitForTimeout(300);
    await A.p.click('#keptDrop');
    const armed = await A.p.evaluate(([HK]) => [document.getElementById('keptDrop').textContent, !!localStorage.getItem(HK + '-backup')], [HK]);
    await A.p.click('#keptDrop');
    const gone = await A.p.evaluate(([HK]) => [localStorage.getItem(HK + '-backup'), document.getElementById('keptPanel').hidden, document.getElementById('dataMsg').textContent], [HK]);
    ok('4 Delete copy takes a second tap, then the copy is gone', armed[0] === 'Tap again to delete' && armed[1] && gone[0] === null && gone[1] && gone[2] === 'The kept copy was deleted.', JSON.stringify([armed, gone]));
    ok('4: no page errors but the planted one', A.errs.every(e => /test: build broke/.test(e)), A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 5: the card says when this browser last saved a backup, calmly ----
  {
    const A = await mk();
    await seed(A.p, {}); await A.p.goto(base); await A.p.waitForTimeout(300);
    const first = await T(A.p, '#bkLast');
    ok('5 never backed up: a plain "No backup saved yet."', first === 'No backup saved yet.' && await A.p.$eval('#bkLast', e => getComputedStyle(e).color === getComputedStyle(e.parentNode).color), first);
    await Promise.all([A.p.waitForEvent('download', { timeout: 8000 }), A.p.click('#bkSave')]);
    const after = await A.p.evaluate(() => [document.getElementById('bkLast').textContent, localStorage.getItem('shift-hours-backup-at')]);
    ok('5 after Save backup: "Last backup today." and the time is kept in its own key', after[0] === 'Last backup today.' && !isNaN(new Date(after[1])), JSON.stringify(after));
    const thisYear = new Date().getFullYear();
    await A.p.evaluate(y => localStorage.setItem('shift-hours-backup-at', y + '-03-04T12:00:00.000Z'), thisYear); await A.p.reload(); await A.p.waitForTimeout(300);
    const t1 = await T(A.p, '#bkLast');
    await A.p.evaluate(y => localStorage.setItem('shift-hours-backup-at', (y - 1) + '-03-04T12:00:00.000Z'), thisYear); await A.p.reload(); await A.p.waitForTimeout(300);
    const t2 = await T(A.p, '#bkLast');
    ok('5 an older backup names its day, and the year when it is not this year', t1 === 'Last backup Mar 4.' && t2 === 'Last backup Mar 4, ' + (thisYear - 1) + '.', t1 + ' / ' + t2);
    // another tab's backup shows here too
    const B = await A.ctx.newPage(); await B.goto(base); await B.waitForTimeout(300);
    await Promise.all([B.waitForEvent('download', { timeout: 8000 }), B.click('#bkSave')]); await A.p.waitForTimeout(200);
    ok('5 a backup saved in another tab shows here', (await T(A.p, '#bkLast')) === 'Last backup today.', await T(A.p, '#bkLast'));
    await A.p.evaluate(() => localStorage.setItem('shift-hours-backup-at', 'junk')); await A.p.reload(); await A.p.waitForTimeout(300);
    ok('5 a damaged time reads as no backup', (await T(A.p, '#bkLast')) === 'No backup saved yet.');
    await A.p.screenshot({ path: path.join(process.env.SHOTS || require('os').tmpdir(), `lastbk-${w}-${scheme}.png`), fullPage: true });
    ok('5: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 6: hostile and broken input: never a crash, never a half restore, always plain words ----
  {
    const A = await mk();
    const H0 = { fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '800', ap: 'am' }, end: { v: '400', ap: 'pm' }, live: false, liveAt: 0, outAt: 0, br: [blankBr(), blankBr(), blankBr()], week: [day('800', '400', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')] };
    await seed(A.p, { [HK]: H0 }); await A.p.goto(base); await A.p.waitForTimeout(300);
    const before = await A.p.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
    // normalise always gives the full shape back
    const norm = await A.p.evaluate(() => {
      const N = window.__hours.normalise, bad = [];
      let deep = {}; const top = deep; for (let i = 0; i < 3000; i++) { deep.a = {}; deep = deep.a; }
      const cases = [null, 1, 'x', [], { week: 'x' }, { week: [null, 1, 'a', [], { s: 5, e: { v: { x: 1 } }, adj: '1e9' }] }, { start: { v: 'x'.repeat(1e6) } }, JSON.parse('{"__proto__":{"fmt":"24"},"week":[]}'), { br: { length: 3 } }, { nBreaks: 1e308, round: '15' }, { liveAt: 'abc', live: true }, { outAt: Infinity, liveAt: -5 }, JSON.parse('{"live":true,"liveAt":1e400,"outAt":1e300}'), { week: Array(1e5).fill({}) }, { fmt: { toString: 1 } }, top];
      cases.forEach((c, i) => { try { const n = N(c); if (!(n.week.length === 7 && n.br.length === 3 && typeof n.start.v === 'string' && n.week.every(d => typeof d.s.v === 'string' && Number.isFinite(d.adj)) && [0, 1, 2, 3].includes(n.nBreaks) && !isNaN(new Date(n.liveAt)) && !isNaN(new Date(n.outAt)) && (n.live === false || n.liveAt > 0))) bad.push(i); } catch (e) { bad.push(i + ' threw ' + e.message); } });
      return bad;
    });
    ok('6 normalise gives the full saved shape back for every broken input', !norm.length, norm.join(', '));
    // broken move links are refused with words, and a made-up link that inflates to 50 MB is stopped early
    const links = await A.p.evaluate(async () => {
      const D = window.__backup.decode, out = [];
      const z = async txt => { const zs = new Uint8Array(await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); let t = ''; zs.forEach(x => { t += String.fromCharCode(x); }); return 'z' + btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
      // a well-formed bundle padded to 2 MB: a real week is a few KB, so this is made up
      const bomb = await z(JSON.stringify({ app: 'shift-hours', v: 1, hours: { start: { v: ' '.repeat(2e6) } } }));
      for (const p of ['z', 'zA', 'zAAAA', 'j', 'jxyz', 'x123', 'z' + 'A'.repeat(5000), bomb]) {
        const t0 = performance.now(); let r;
        try { await D(p); r = 'decoded'; } catch (e) { r = 'refused'; }
        out.push([p.slice(0, 6), r, Math.round(performance.now() - t0)]);
      }
      return out;
    });
    ok('6 every broken move link is refused', links.slice(0, 7).every(l => l[1] === 'refused'), JSON.stringify(links));
    ok('6 a made-up link that inflates past 1 MB is refused (it could fill the memory)', links[7][1] === 'refused', JSON.stringify(links[7]));
    await A.p.goto(base + '#move=zAAAA'); await A.p.waitForTimeout(400);
    ok('6 and the page says so in words', /damaged/.test(await T(A.p, '#dataMsg')) && !/move=/.test(await A.p.evaluate(() => location.href)), await T(A.p, '#dataMsg'));
    // broken and hostile backup files
    const files = {
      'not JSON': 'hello', 'empty': '', 'deep nesting': '{"app":"shift-hours","hours":' + '['.repeat(20000),
      'hours as a list': '{"app":"shift-hours","hours":[]}',
      'odd per diem': '{"app":"shift-hours","perdiem":{"sel":{"t":"p","n":{"a":1},"st":"' + 'W'.repeat(100000) + '"}}}'
    };
    const seen = {};
    for (const [k, t] of Object.entries(files)) {
      await A.p.evaluate(() => { document.getElementById('dataMsg').hidden = true; document.getElementById('inPanel').hidden = true; });
      await A.p.setInputFiles('#bkFile', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(t) }); await A.p.waitForTimeout(300);
      seen[k] = await A.p.evaluate(() => ({ msg: document.getElementById('dataMsg').hidden ? '' : document.getElementById('dataMsg').textContent, ask: document.getElementById('inPanel').hidden ? '' : document.getElementById('inText').textContent, wide: document.scrollingElement.scrollWidth > innerWidth }));
    }
    ok('6 a file that is not a backup is refused in words', ['not JSON', 'empty', 'deep nesting'].every(k => seen[k].msg === 'That file is not a Shift Hours backup.' && !seen[k].ask), JSON.stringify(seen).slice(0, 300));
    ok('6 an odd per diem place reads as words and the page does not widen', /^A backup file is ready: per diem for \?, W{60}\. /.test(seen['odd per diem'].ask) && !seen['odd per diem'].wide, seen['odd per diem'].ask.slice(0, 120));
    // a 5 MB backup that does not fit: nothing changes
    await A.p.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (v.length > 4e6) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; });
    await A.p.setInputFiles('#bkFile', { name: 'big.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'shift-hours', v: 1, hours: { start: { v: 'x'.repeat(5e6) }, week: [] }, perdiem: { sel: { t: 'z', z: '10001' } } })) });
    await waitIn(A.p); await A.p.click('#inYes'); await A.p.waitForTimeout(300);
    const after = await A.p.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
    ok('6 a 5 MB backup that does not fit changes nothing and says so', after === before && /Nothing was changed/.test(await T(A.p, '#dataMsg')), (after === before) + ' ' + await T(A.p, '#dataMsg'));
    // stored junk that is not saved hours opens blank, not with the example 9:00 to 5:30 as real times
    for (const junk of ['"text"', '5', '[]']) {
      await seed(A.p, { [HK]: junk }); await A.p.goto(base); await A.p.waitForTimeout(300);
      ok('6 stored ' + junk + ' opens blank', (await A.p.inputValue('#startIn')) === '' && (await A.p.inputValue('#endIn')) === '', await A.p.inputValue('#startIn'));
    }
    ok('6: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 7: offline: the second visit opens with no network, with its saved week, Move and the rates already opened ----
  if (!process.env.NO_SW) {
    const A = await mk({ sw: true });
    await A.p.goto(base); await A.p.evaluate(() => navigator.serviceWorker.ready); await A.p.waitForTimeout(1500);
    const cached = await A.p.evaluate(async () => { const ks = await caches.keys(), c = await caches.open(ks[0]); return (await c.keys()).map(r => r.url); });
    ok('7 the first visit saves the page, icons, manifest and qr.js', ['index.html', 'manifest.webmanifest', 'icon-192.png', 'qr.js'].every(f => cached.some(u => u.endsWith('/' + f))) && !cached.some(u => /data\//.test(u)), cached.length + ' entries');
    const fonts = cached.some(u => /fonts\.googleapis/.test(u));
    await A.p.fill('#startIn', '845'); await A.p.fill('#endIn', '517'); await A.p.evaluate(() => document.querySelector('#viewSeg [data-v="pd"]').click());
    await A.p.waitForFunction(() => window.__perdiem && document.getElementById('pdQ') && !/load/i.test(document.getElementById('pdView').innerText.slice(0, 200)), null, { timeout: 15000 }).catch(() => {});
    await A.p.waitForTimeout(1000); await A.p.evaluate(() => document.querySelector('#viewSeg [data-v="hr"]').click()); await A.p.waitForTimeout(300);
    await A.ctx.setOffline(true);
    await A.p.reload(); await A.p.waitForTimeout(800);
    const off = await A.p.evaluate(() => ({ start: document.getElementById('startIn').value, hm: document.getElementById('hm').textContent, inter: document.fonts.check('16px Inter') && [...document.fonts].some(f => f.family === 'Inter' && f.status === 'loaded') }));
    ok('7 offline, the page opens with the saved shift', off.start === '845' && off.hm.startsWith('8.53'), JSON.stringify(off));
    if (fonts) ok('7 offline, the page keeps its own fonts', off.inter, JSON.stringify(off));
    await A.p.click('#bkMove'); await A.p.waitForFunction(() => document.querySelector('#qrBox svg') || !document.getElementById('dataMsg').hidden, null, { timeout: 8000 });
    ok('7 offline, Move still draws the code', await A.p.evaluate(() => !!document.querySelector('#qrBox svg')), await T(A.p, '#dataMsg'));
    await A.p.evaluate(() => document.querySelector('#viewSeg [data-v="pd"]').click()); await A.p.waitForTimeout(1500);
    ok('7 offline, the per diem rates opened before still work', await A.p.evaluate(() => !!(window.__perdiem && window.__perdiem.core && window.__perdiem.core.zip && window.__perdiem.core.zip('98101'))), await A.p.evaluate(() => document.getElementById('pdView').innerText.slice(0, 120)));
    await A.ctx.setOffline(false);
    ok('7: no page errors', !A.errs.filter(e => !/504|Failed to fetch|ERR_/.test(e)).length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 8: Move: a full week with three breaks still makes a code a phone can read, and the link leaves no trace in history ----
  {
    const A = await mk();
    const br3 = [{ min: '30', s: { v: '12:15', ap: 'pm' }, e: { v: '12:45', ap: 'pm' } }, { min: '15', s: { v: '3:30', ap: 'pm' }, e: { v: '3:45', ap: 'pm' } }, { min: '45', s: { v: '7:15', ap: 'pm' }, e: { v: '8:00', ap: 'pm' } }];
    const full = { fmt: '12', nBreaks: 3, breakMode: 'time', round: 15, roundBreaks: 0, start: { v: '6:45', ap: 'am' }, end: { v: '11:59', ap: 'pm' }, live: true, liveAt: Date.now() - 3600e3, outAt: 0, br: br3,
      week: [day('6:45', '5:15', '30'), day('7:00', '11:45', '105'), day('6.75', '3.5', '45'), day('645', '515', '30'), day('700', '330', '30'), day('800', '1200', '0'), day('900', '500', '60')] };
    full.week[3].adj = 60;
    const trip = { sel: { t: 'p', st: 'CA', n: 'San Luis Obispo' }, ch: 123, leave: '2026-11-09', back: '2026-11-22', given: { '2026-11-10': ['B', 'L', 'D'], '2026-11-11': ['B'], '2026-11-12': ['L'], '2026-11-13': ['D'], '2026-11-14': ['B', 'L'] } };
    await seed(A.p, { [HK]: full, [PK]: trip }); await A.p.goto(base); await A.p.waitForTimeout(300);
    await A.p.click('#bkMove'); await A.p.waitForSelector('#qrBox svg', { timeout: 8000 });
    const q = await A.p.evaluate(() => { const s = document.querySelector('#qrBox svg'), n = +s.getAttribute('viewBox').split(' ')[2]; return { n, ver: (n - 17) / 4, px: s.getBoundingClientRect().width / n }; });
    // version 20 (97 modules) at 2.5 CSS px a module is about what a phone camera reads off another screen
    ok('8 a full week, three breaks, a live punch and a trip fit a QR code a camera can read', q.ver <= 20 && q.px >= 2.5, JSON.stringify(q));
    const hs = await A.p.evaluate(() => ['bkCopy', 'bkClose'].map(id => document.getElementById(id).getBoundingClientRect().height));
    ok('8 Close is as tall as Copy link beside it', hs[0] === hs[1], hs.join(' / '));
    const words = await A.p.$$eval('#movePanel .dside p', l => l.map(x => x.textContent));
    ok('8 the Move panel says it in two short sentences each', words[0] === 'On the other device, scan this code with the camera or open the link. The link holds your data, so keep it to yourself.' && words[1] === 'On iPhone the link opens in Safari, not in the app on your home screen. To move into that app, use Save backup here and Restore there.', words.join(' / '));
    const link = await A.p.evaluate(async () => location.origin + location.pathname + '#move=' + await window.__backup.encode(window.__backup.bundle()));
    // opened in a tab that already shows the page: after the answer, Back does not bring the link back
    await seed(A.p, {}); await A.p.goto(base); await A.p.waitForTimeout(200);
    await A.p.goto(link); await waitIn(A.p); await A.p.click('#inNo'); await A.p.waitForTimeout(100);
    const here = await A.p.evaluate(() => location.href); await A.p.goBack().catch(() => {}); await A.p.waitForTimeout(200);
    const back = await A.p.evaluate(() => location.href);
    ok('8 after Keep mine the link is gone from the address bar and from Back', !/move=/.test(here) && !/move=/.test(back), here + ' / ' + back);
    ok('8: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 9: storage turned off: the page still works and says in words that nothing is kept ----
  {
    const A = await mk();
    await A.ctx.addInitScript(() => { const deny = { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } }; Object.defineProperty(window, 'localStorage', deny); Object.defineProperty(window, 'sessionStorage', deny); });
    await A.p.goto(base); await A.p.waitForTimeout(400);
    await A.p.fill('#startIn', '900'); await A.p.fill('#endIn', '500'); await A.p.waitForTimeout(400);
    ok('9 storage off: the page still adds up', (await T(A.p, '#hm')).startsWith('8.00'), await T(A.p, '#hm'));
    ok('9 and the card says the changes are not being saved', /not saving your changes/.test(await T(A.p, '#dataMsg')), await T(A.p, '#dataMsg'));
    await A.p.click('#bkSave'); const m1 = await T(A.p, '#dataMsg');
    await A.p.click('#bkMove'); const m2 = await T(A.p, '#dataMsg');
    await A.p.setInputFiles('#bkFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'shift-hours', v: 1, hours: { start: { v: '700', ap: 'am' } } })) });
    await waitIn(A.p); await A.p.click('#inYes'); await A.p.waitForTimeout(300); const m3 = await T(A.p, '#dataMsg');
    ok('9 Save backup, Move and Restore each say why they can\'t', /^Can’t back up/.test(m1) && /^Can’t move your data/.test(m2) && /^Nothing was changed/.test(m3) && (await A.p.inputValue('#startIn')) === '900', [m1, m2, m3].join(' / '));
    await A.p.evaluate(() => document.querySelector('#viewSeg [data-v="pd"]').click()); await A.p.waitForTimeout(300);
    await A.p.evaluate(() => document.querySelector('#viewSeg [data-v="mo"]').click()); await A.p.waitForTimeout(200);
    ok('9: no page errors with storage off', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  // ---- 10: two tabs: a restore in one shows in the other, which writes nothing old back; a tab left in the background takes the newer week ----
  {
    const A = await mk();
    // a tab the browser has frozen in the background gets no storage events: window.__mute stands in for that
    await A.ctx.addInitScript(() => { const add = window.addEventListener; window.addEventListener = function (t, f, o) { if (t === 'storage') { const g = f; f = e => { if (!window.__mute) g(e); }; } return add.call(this, t, f, o); }; });
    const H = { fmt: '12', nBreaks: 0, breakMode: 'min', round: 0, roundBreaks: 1, start: { v: '800', ap: 'am' }, end: { v: '400', ap: 'pm' }, live: true, liveAt: Date.now() - 3600e3, outAt: 0, br: [blankBr(), blankBr(), blankBr()], week: [day('800', '400', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', ''), day('', '', '')] };
    await seed(A.p, { [HK]: H }); await A.p.goto(base); await A.p.waitForTimeout(300);
    const B = await A.ctx.newPage(); await B.goto(base); await B.waitForTimeout(300);
    const R2 = JSON.parse(JSON.stringify(H)); R2.live = false; R2.liveAt = 0; R2.start.v = '615'; R2.end.v = '245'; R2.week[3] = day('615', '245', '30');
    await A.p.setInputFiles('#bkFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'shift-hours', v: 1, hours: R2 })) });
    const ask = (await waitIn(A.p), await T(A.p, '#inText'));
    ok('10 a restore over a live punch says it replaces the running punch clock', /the running punch clock/.test(ask), ask);
    await replace(A.p);
    await B.waitForTimeout(600); await B.evaluate(() => { window.__hours.tickLive(); dispatchEvent(new Event('pagehide')); }); await B.waitForTimeout(400);
    const both = await A.p.evaluate(HK => [document.getElementById('startIn').value, JSON.parse(localStorage.getItem(HK)).start.v, JSON.parse(localStorage.getItem(HK)).live], HK);
    ok('10 the other tab shows the restored week and saves nothing old over it', (await B.inputValue('#startIn')) === '615' && (await B.inputValue('#w3s')) === '615' && both[0] === '615' && both[1] === '615' && both[2] === false, JSON.stringify(both) + ' B ' + await B.inputValue('#startIn'));
    // B goes to the background, the week changes elsewhere, B comes back
    await B.evaluate(() => { window.__mute = true; Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await A.p.evaluate(HK => { const x = JSON.parse(localStorage.getItem(HK)); x.week[5] = { s: { v: '900', ap: 'am' }, e: { v: '500', ap: 'pm' }, brk: '', adj: 0 }; localStorage.setItem(HK, JSON.stringify(x)); }, HK); await A.p.waitForTimeout(400);
    const asleep = await B.inputValue('#w5s').catch(() => '');
    await B.evaluate(() => { window.__mute = false; Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); dispatchEvent(new Event('pagehide')); });
    await B.waitForTimeout(300);
    ok('10 a background tab that comes back takes the newer week and keeps it', asleep !== '900' && (await B.inputValue('#w5s')) === '900' && (await stored(A.p, HK)).week[5].s.v === '900', await B.inputValue('#w5s'));
    ok('10: no page errors', !A.errs.length, A.errs.join(' | ')); await A.ctx.close();
  }

  await b.close();
  console.log(R.join('\n'));
  process.exit(R.some(x => x.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(R.join('\n')); console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
