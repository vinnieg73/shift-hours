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

  console.log(R.join('\n'));
  await b.close();
  process.exit(R.some(r => r.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log('CRASH ' + e.stack); process.exit(2); });
