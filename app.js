(function () {
  'use strict';
  /* ================= data ================= */
  const KEY = 'triptally';
  const DEF = { goal: 0, weekStart: 1, incentiveWith: 'base', mileRate: 76, theme: 'auto' };
  let S = load();
  let tab = 'home', homeWeek = null, range = 'week', filter = 'all', sheetOnClose = null;

  function load() {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { /* start clean */ }
    return shape(d);
  }
  // A trip's own incentive is part of its base pay. `extra` remembers how much of the base that was.
  function fold(t) {
    if (t && t.incentive > 0 && Number.isFinite(t.base)) { t.base += t.incentive; t.extra = t.incentive; t.incentive = 0; }
    return t;
  }
  function shape(d) {
    return { v: 1, trips: Array.isArray(d.trips) ? d.trips.map(fold) : [], incentives: Array.isArray(d.incentives) ? d.incentives : [],
      days: d.days || {}, pays: d.pays || {}, settings: Object.assign({}, DEF, d.settings), backup: d.backup || 0 };
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
    catch (e) { toast("This phone wouldn't save that. Turn off Private Browsing or free up space."); return false; }
  }

  /* ================= helpers ================= */
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usd0 = c => '$' + Math.round(c / 100).toLocaleString('en-US');
  const cents = v => { const n = parseFloat(String(v).replace(/[^0-9.-]/g, '')); return isFinite(n) ? Math.round(n * 100) : null; };
  const plain = c => c == null ? '' : (c / 100).toFixed(2);
  const pad = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const D = s => { const p = s.split('-'); return new Date(+p[0], p[1] - 1, +p[2], 12); };
  const shift = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
  const today = () => iso(new Date());
  const fmt = (s, o) => D(s).toLocaleDateString('en-US', o);
  const md = s => fmt(s, { month: 'short', day: 'numeric' });
  const wmd = s => fmt(s, { weekday: 'short', month: 'short', day: 'numeric' });
  const dayName = s => s === today() ? 'Today' : s === shift(today(), -1) ? 'Yesterday' : wmd(s);
  const hm = m => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60); return (h % 12 || 12) + ':' + pad(m % 60) + (h < 12 ? ' AM' : ' PM'); };
  const h1 = m => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60); return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); };
  const t24 = m => m == null ? '' : pad(Math.floor((m % 1440) / 60)) + ':' + pad(m % 60);
  const un24 = v => { const m = /^(\d{1,2}):(\d{2})/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const dur = m => { m = Math.round(m); const h = Math.floor(m / 60); return h ? h + 'h' + (m % 60 ? ' ' + m % 60 + 'm' : '') : m + ' min'; };
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const weekOf = s => shift(s, -((D(s).getDay() - S.settings.weekStart + 7) % 7));
  const payday = wk => { let d = shift(wk, 7); while (D(d).getDay() !== 2) d = shift(d, 1); return d; };
  const daysTo = s => Math.round((D(s) - D(today())) / 864e5);

  /* ================= trip maths ================= */
  const total = t => t.base + t.tips + t.incentive;
  const lastStop = t => t.stops.length ? Math.max(...t.stops.map(s => s.time == null ? -1 : s.time)) : -1;
  const startOf = t => t.pickup == null ? null : t.pickup - (t.shop || 0);
  const timed = t => t.pickup != null && lastStop(t) >= t.pickup;
  const minutes = t => timed(t) ? lastStop(t) - startOf(t) : 0;
  const deadline = t => {
    const d = D(t.date); d.setHours(0, 0, 0, 0);
    const m = lastStop(t) >= 0 ? lastStop(t) : (t.pickup == null ? 1439 : t.pickup + 60);
    return d.getTime() + m * 6e4 + 864e5;
  };
  // pending: customer can still change it. check: 24 hours are up but the amount on file is older than that.
  const tipState = t => t.tipFinal || (t.tipSeen || 0) >= deadline(t) ? 'final' : Date.now() < deadline(t) ? 'pending' : 'check';

  // counted only once you've earned it, on the day you earned it
  const earnedOn = x => x.earned || null;
  const incName = x => x.name || (x.target ? `${usd0(x.amount)} for ${x.target} trips` : 'Incentive');
  const incState = x => x.earned ? 'earned' : x.missed ? 'missed' : x.end < today() ? 'ended' : 'open';
  const byTime = (a, b) => a.date === b.date ? (a.pickup || 0) - (b.pickup || 0) : a.date < b.date ? -1 : 1;

  function sum(from, to, trips) {
    const list = (trips || S.trips).filter(t => t.date >= from && t.date <= to).sort(byTime);
    const r = { list, n: list.length, base: 0, tips: 0, inc: 0, active: 0, span: 0, timedPay: 0, miles: 0, gas: 0, open: 0, days: {} };
    list.forEach(t => {
      r.base += t.base; r.tips += t.tips; r.inc += t.incentive;
      if (tipState(t) !== 'final') r.open++;
      (r.days[t.date] = r.days[t.date] || []).push(t);
    });
    Object.values(r.days).forEach(ts => {
      const k = ts.filter(timed); if (!k.length) return;
      const iv = k.map(t => [startOf(t), lastStop(t)]).sort((a, b) => a[0] - b[0]);
      let end = -1e9, act = 0;
      iv.forEach(([a, b]) => { if (b > end) { act += b - Math.max(a, end); end = b; } });
      r.active += act; r.span += end - iv[0][0]; r.timedPay += k.reduce((s, t) => s + total(t), 0);
    });
    if (!trips) {
      S.incentives.forEach(x => { const d = earnedOn(x); if (d && d >= from && d <= to) r.inc += x.amount; });
      Object.keys(S.days).forEach(d => { if (d >= from && d <= to) { r.miles += S.days[d].miles || 0; r.gas += S.days[d].gas || 0; } });
    }
    r.total = r.base + r.tips + r.inc;
    r.milesPay = trips ? 0 : Object.keys(S.days).filter(d => d >= from && d <= to && S.days[d].miles).reduce((a, d) => a + (r.days[d] || []).reduce((b, t) => b + total(t), 0), 0);
    r.perActive = r.active ? r.timedPay / r.active * 60 : null;
    r.perOut = r.span ? r.timedPay / r.span * 60 : null;
    return r;
  }
  function deposits(wk) {
    const s = sum(wk, shift(wk, 6)), withTips = S.settings.incentiveWith === 'tips';
    return { s, base: s.base + (withTips ? 0 : s.inc), tips: s.tips + (withTips ? s.inc : 0),
      baseName: withTips || !s.inc ? 'Base pay' : 'Base + incentives', tipsName: withTips && s.inc ? 'Tips + incentives' : 'Tips' };
  }

  /* ================= pieces ================= */
  const ICON = {
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    l: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>',
    r: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>'
  };
  const top = title => `<div class="top"><h1>${title}</h1><button class="icon" data-act="settings" aria-label="Settings">${ICON.gear}</button></div>`;
  const legend = inc => `<div class="legend"><span><i class="dot c-base"></i>Base</span><span><i class="dot c-tips"></i>Tips</span>${inc ? '<span><i class="dot c-inc"></i>Incentives</span>' : ''}</div>`;
  const tipNote = t => {
    const st = tipState(t);
    if (st === 'pending') { const h = Math.max(1, Math.ceil((deadline(t) - Date.now()) / 36e5)); return `<span class="pend">Tip can change for ${h}h</span>`; }
    if (st === 'check') return '<span class="pend">Check final tip</span>';
    return '';
  };

  function road(ts) {
    const k = ts.filter(timed); if (!k.length) return '<p class="note">Add pickup and delivery times to see this day on the road.</p>';
    const a = Math.min(...k.map(startOf)), b = Math.max(...k.map(lastStop)), w = Math.max(b - a, 1), pc = m => (m - a) / w * 100;
    let last = -99, amts = '', blocks = '', hrs = '';
    k.forEach(t => {
      const l = pc(startOf(t)), r = pc(lastStop(t)), mid = Math.min(95, Math.max(5, (l + r) / 2));
      if (mid - last >= 9) { amts += `<span style="left:${mid.toFixed(1)}%">${usd0(total(t))}</span>`; last = mid; }
      blocks += `<button data-act="trip" data-id="${t.id}" style="left:${l.toFixed(2)}%;width:${(r - l).toFixed(2)}%" aria-label="${esc(t.store)}, ${hm(startOf(t))} to ${hm(lastStop(t))}, ${usd(total(t))}"><i></i></button>`;
    });
    hrs = `<span style="left:0">${hm(a)}</span>`;
    const step = w > 420 ? 120 : 60;
    for (let h = Math.ceil(a / step) * step; h < b; h += step) if (pc(h) > 22 && pc(h) < 78) hrs += `<span style="left:${pc(h).toFixed(1)}%">${h1(h)}</span>`;
    hrs += `<span style="left:100%">${hm(b)}</span>`;
    return `<div class="road-amts" aria-hidden="true">${amts}</div><div class="road">${blocks}</div><div class="road-hrs" aria-hidden="true">${hrs}</div>`;
  }
  const rate = v => v == null ? '–' : usd(v);
  const dayStats = s => `<div class="stats num"><div><b>${rate(s.perActive)}</b><span>per active hour</span></div><div><b>${rate(s.perOut)}</b><span>per hour out</span></div><div><b>${s.span ? dur(s.span - s.active) : '–'}</b><span>between trips</span></div></div>`;

  const mi = n => n.toLocaleString('en-US', { maximumFractionDigits: 1 }) + (n === 1 ? ' mile' : ' miles');
  function milesRow(date, s) {
    const x = S.days[date] || {};
    const sub = x.miles ? [s.total ? usd(s.total / x.miles) + ' a mile' : '', x.gas ? usd(s.total - x.gas) + ' left after gas' : ''].filter(Boolean).join(', ') : x.odoStart ? 'Started at ' + x.odoStart.toLocaleString('en-US') : 'See what the day paid per mile';
    return `<button class="row" data-act="miles" data-date="${date}"><b>${x.miles ? mi(x.miles) : x.odoStart ? 'Add end reading' : 'Add miles'}</b><span class="amt">${x.miles ? 'Edit' : '+'}</span><small class="num">${sub || 'No trips on this day'}</small></button>`;
  }

  function tripRow(t, showDay) {
    const bits = [showDay ? dayName(t.date) + (t.pickup != null ? ', ' + hm(t.pickup) : '') : t.pickup != null ? hm(t.pickup) : 'No time'];
    if (t.stops.length > 1) bits.push(t.stops.length + ' stops');
    const st = tipNote(t);
    return `<button class="row" data-act="trip" data-id="${t.id}"><b>${esc(t.store || 'Store not set')}</b><span class="amt num">${usd(total(t))}</span>
      <small>${bits.join(', ')}</small><small class="r">${st || (t.tips ? usd(t.tips) + ' tip' : 'No tip')}</small></button>`;
  }

  /* ================= screens ================= */
  function installCard() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (!ios || app) return '';
    return `<section class="alert"><b>Add this to your Home Screen first</b>Tap the Share button, then "Add to Home Screen", and open it from there. Trips saved here in the browser don't carry over to the app.</section>`;
  }

  function home() {
    if (!S.trips.length && !S.incentives.length) return `${top('TripTally')}${installCard()}
      <div class="sign-wrap"><div class="sign"><div><p class="when" style="color:inherit;margin:0;font-size:26px;font-weight:800">Know what Tuesday pays before it lands</p>
      <p style="font-size:17px;line-height:1.4">Upload your trip screenshots. Each one becomes base pay and tip, sorted into your two deposits.</p></div></div></div>
      <div class="btns"><button class="btn main" data-act="pick">Upload trip screenshots</button><button class="btn" style="background:var(--card)" data-act="paste">Paste a screenshot</button></div>
      <section><h2 style="margin-bottom:8px">How to get the screenshots</h2><ol class="steps"><li>In the driver app, open a finished trip from your earnings.</li><li>Take a screenshot that shows the pay and the pickup and delivery times.</li><li>Upload as many as you like at once. Spark's Incentives screen works too.</li></ol>
      <p class="note" style="margin-top:12px">Screenshots are read on your phone and never leave it.</p></section>
      <div class="btns"><button class="btn" style="background:var(--card)" data-act="restore">Restore a backup</button></div>`;

    let wk = weekOf(today()); const prev = shift(wk, -7);
    if (payday(prev) >= today()) wk = prev;
    const d = deposits(wk), pd = payday(wk), n = daysTo(pd), end = shift(wk, 6), left = daysTo(end);
    const inTxt = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`;
    const foot = left > 0 ? `Trips through ${fmt(end, { weekday: 'long' })} still add to this.` : left === 0 ? 'Last day to add to this deposit.' : `For trips ${md(wk)} to ${md(end)}.`;

    const check = S.trips.filter(t => tipState(t) === 'check'), pending = S.trips.filter(t => tipState(t) === 'pending');
    const alert = check.length ? `<section class="alert"><b>${plural(check.length, 'tip')} ready to confirm</b>24 hours are up. Upload a fresh screenshot if a tip changed, or keep the amounts you have.
      <div class="btns"><button class="btn" data-act="keep-tips">Keep ${check.length === 1 ? 'it' : 'all ' + check.length}</button><button class="btn" data-act="show-tips">Look first</button></div></section>` : '';

    const latest = S.trips.map(t => t.date).sort().pop();
    let dayBlock = '';
    if (latest) {
      const s = sum(latest, latest);
      dayBlock = `<section><div class="head"><h2>${dayName(latest)}</h2><button class="link num" data-act="day" data-date="${latest}">${usd(s.total)}, ${plural(s.n, 'trip')}</button></div>
        <div class="rows"><div style="padding:16px">${road(s.list)}${dayStats(s)}</div><div style="border-top:1px solid var(--line)">${milesRow(latest, s)}</div></div></section>`;
    }
    return `${top('Next deposit')}${installCard()}${alert}
      <div class="sign-wrap"><div class="tab"><span>${inTxt}</span></div><div class="sign"><div>
        <div class="when">${fmt(pd, { weekday: 'long', month: 'short', day: 'numeric' })}</div>
        <div class="sum">${usd(d.s.total)}</div>
        <dl class="num"><dt>${d.baseName}</dt><dd>${usd(d.base)}</dd><dt>${d.tipsName}</dt><dd>${usd(d.tips)}</dd></dl>
        <p>${foot}${d.s.open ? ` ${plural(d.s.open, 'tip')} not final yet.` : ''}</p></div></div>
        <div class="btns" style="margin-top:14px"><button class="btn main" data-act="paste">Paste screenshot</button><button class="btn" style="background:var(--card)" data-act="pick">Choose photos</button></div></div>
      ${dayBlock}${incentiveBlock()}${weekChart()}${goalBlock()}`;
  }

  function weekChart() {
    const cur = weekOf(today()), wk = homeWeek || (sum(cur, shift(cur, 6)).n || !S.trips.length ? cur : weekOf(S.trips.map(t => t.date).sort().pop()));
    const days = [...Array(7)].map((_, i) => { const d = shift(wk, i); return { d, s: sum(d, d) }; });
    const max = Math.max(...days.map(x => x.s.total), 1), all = sum(wk, shift(wk, 6)), H = 118;
    const col = ({ d, s }) => {
      const part = (v, c) => v > 0 ? `<i class="${c}" style="height:${Math.max(2, v / max * H).toFixed(1)}px"></i>` : '';
      return `<button class="${d === today() ? 'now' : ''}" data-act="day" data-date="${d}" aria-label="${wmd(d)}: ${usd(s.total)}. Base ${usd(s.base)}, tips ${usd(s.tips)}${s.inc ? `, incentives ${usd(s.inc)}` : ''}">
        <span class="plot">${s.total ? `<b>${usd0(s.total)}</b>` : ''}<span class="stack">${part(s.base, 'c-base')}${part(s.tips, 'c-tips')}${part(s.inc, 'c-inc')}</span></span><span class="day">${fmt(d, { weekday: 'short' })}</span></button>`;
    };
    return `<section><div class="head"><h2>${wk === cur ? 'This week' : md(wk) + ' to ' + md(shift(wk, 6))}</h2><div class="pager">
      <button class="icon" data-act="week" data-w="${shift(wk, -7)}" aria-label="Previous week">${ICON.l}</button><button class="icon" data-act="week" data-w="${shift(wk, 7)}" aria-label="Next week" ${wk >= cur ? 'disabled' : ''}>${ICON.r}</button></div></div>
      <div class="card"><div class="week num">${days.map(col).join('')}</div>${legend(all.inc)}
      <dl class="sums num" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)"><dt>${plural(all.n, 'trip')}</dt><dd>${usd(all.total)}</dd>${all.miles ? `<dt>${mi(all.miles)}</dt><dd>${usd(all.milesPay / all.miles)} a mile</dd>` : ''}</dl></div></section>`;
  }
  function goalBlock() {
    const g = S.settings.goal, wk = weekOf(today()), s = sum(wk, shift(wk, 6));
    if (!g) return `<section><button class="card press" style="width:100%" data-act="settings"><b style="font-weight:750">Set a weekly goal</b><div class="note">See how much you need per day to hit it.</div></button></section>`;
    const left = g - s.total, days = daysTo(shift(wk, 6)) + 1;
    return `<section class="card"><div class="head" style="margin:0"><h2>Weekly goal</h2><b class="num">${usd(s.total)} of ${usd0(g)}</b></div>
      <div class="meter" role="img" aria-label="${Math.round(s.total / g * 100)} percent of goal"><i style="width:${Math.min(100, s.total / g * 100)}%"></i></div>
      <div class="note">${left <= 0 ? `Goal reached, ${usd(-left)} over.` : `${usd(left)} to go. That's ${usd(left / days)} a day for ${plural(days, 'day')}, today included.`}</div></section>`;
  }
  function incentiveBlock() {
    const live = S.incentives.filter(x => ['open', 'ended'].includes(incState(x)) || (x.earned && x.earned >= weekOf(today()))).sort((a, b) => a.end < b.end ? -1 : 1);
    if (!live.length) return `<section><button class="card press" style="width:100%" data-act="incentive"><b style="font-weight:750">Add an incentive</b><div class="note">Upload Spark's Incentives screen, or enter one you earned.</div></button></section>`;
    return `<section><div class="head"><h2>Incentives</h2><button class="link" data-act="incentive">Add</button></div><div class="rows">${live.map(x => x.earned ? incRow(x) : incCard(x)).join('')}</div></section>`;
  }
  function incCard(x) {
    const st = incState(x), left = x.target && x.done != null ? Math.max(0, x.target - x.done) : null, days = daysTo(x.end) + 1;
    const when = x.start > today() ? `Starts ${wmd(x.start)}` : x.end === today() ? 'Ends today' : `Ends ${wmd(x.end)}`;
    const line = st === 'ended' ? `Ended ${wmd(x.end)}. Did you earn it?`
      : left === 0 ? 'Trips done. Tap "I earned it" to add it to your pay.'
      : left != null ? `${plural(left, 'more trip')} to go. ${when}${days > 1 && x.start <= today() ? `, about ${Math.ceil(left / days)} a day` : ''}.` : when + '.';
    return `<div class="inc"><button class="inc-top press" data-act="incentive" data-id="${x.id}"><b>${esc(incName(x))}</b><span class="num">${x.target ? `${x.done == null ? '?' : x.done} of ${x.target}` : usd(x.amount)}</span></button>
      ${x.target ? `<div class="meter" role="img" aria-label="${x.done || 0} of ${x.target} trips"><i class="c-inc" style="width:${Math.min(100, (x.done || 0) / x.target * 100)}%"></i></div>` : ''}
      <p class="note">${line}</p><div class="btns"><button class="btn" data-act="earned" data-id="${x.id}">I earned it</button>${st === 'ended' ? `<button class="btn" data-act="missed" data-id="${x.id}">Missed it</button>` : x.target ? `<button class="btn" data-act="plus" data-id="${x.id}">Add 1 trip</button>` : ''}</div></div>`;
  }
  function incRow(x) {
    const st = incState(x);
    const sub = st === 'earned' ? `Earned ${wmd(x.earned)}` : `${x.target && x.done != null ? `${x.done} of ${x.target} trips, ` : ''}${md(x.start)} to ${md(x.end)}`;
    return `<button class="row" data-act="incentive" data-id="${x.id}"><b>${esc(incName(x))}</b><span class="amt num">${usd(x.amount)}</span><small>${sub}</small><small class="r">${{ earned: 'In your pay', missed: 'Missed', ended: '<span class="pend">Did you earn it?</span>', open: 'Not in your pay yet' }[st]}</small></button>`;
  }

  function trips() {
    const stores = [...new Set(S.trips.map(t => t.store).filter(Boolean))].sort();
    const open = S.trips.filter(t => tipState(t) !== 'final').length;
    if (filter !== 'all' && filter !== 'open' && !stores.includes(filter)) filter = 'all';
    if (filter === 'open' && !open) filter = 'all';
    const list = S.trips.filter(t => filter === 'all' || (filter === 'open' ? tipState(t) !== 'final' : t.store === filter)).sort(byTime).reverse();
    const chip = (v, l) => `<button class="chip" data-act="filter" data-f="${esc(v)}" aria-pressed="${filter === v}">${esc(l)}</button>`;
    if (!S.trips.length) return `${top('Trips')}<div class="empty"><p>No trips yet. Upload screenshots from the driver app and they'll be listed here by day.</p><div class="btns"><button class="btn main" data-act="pick">Upload trip screenshots</button></div></div>`;
    const by = {}; list.forEach(t => (by[t.date] = by[t.date] || []).push(t));
    return `${top('Trips')}<div class="chips">${chip('all', 'All')}${open ? chip('open', `Tips not final (${open})`) : ''}${stores.map(s => chip(s, s)).join('')}</div>
      ${Object.keys(by).map(d => `<section><button class="dayhead" data-act="day" data-date="${d}"><span>${dayName(d)}</span><span class="num">${usd(by[d].reduce((a, t) => a + total(t), 0))}</span></button><div class="rows">${by[d].map(t => tripRow(t)).join('')}</div></section>`).join('')}
      ${S.incentives.length ? `<section><h2 style="margin-bottom:10px">Added incentives</h2><div class="rows">${S.incentives.slice().sort((a, b) => a.start < b.start ? 1 : -1).map(incRow).join('')}</div></section>` : ''}`;
  }

  function pay() {
    const wks = [...new Set(S.trips.map(t => weekOf(t.date)).concat(S.incentives.map(earnedOn).filter(Boolean).map(weekOf)))].sort().reverse();
    if (!wks.length) return `${top('Payday')}<div class="empty"><p>Once you add trips, each Tuesday shows here with its two deposits, so you can check them against your bank.</p><div class="btns"><button class="btn main" data-act="pick">Upload trip screenshots</button></div></div>`;
    return top('Payday') + wks.map(wk => {
      const d = deposits(wk), pd = payday(wk), p = S.pays[wk] || {}, n = daysTo(pd);
      const row = (k, name, exp) => {
        const got = p[k];
        let small, right;
        if (got) { const diff = got.amount - exp; small = `Received ${md(got.on)}`; right = !diff ? '<span style="color:var(--good);font-weight:700">Matches</span>' : diff < 0 ? `<span style="color:var(--bad);font-weight:700">${usd(-diff)} short</span>` : `<span style="color:var(--good);font-weight:700">${usd(diff)} extra</span>`; }
        else { small = n > 0 ? 'Expected' : 'Tap when it reaches your bank'; right = k === 'tips' && d.s.open ? `${plural(d.s.open, 'tip')} not final` : ''; }
        return `<button class="row" data-act="deposit" data-w="${wk}" data-k="${k}"><b>${name}</b><span class="amt num">${usd(got ? got.amount : exp)}</span><small>${small}</small><small class="r">${right}</small></button>`;
      };
      return `<section><div class="head"><h2>${wmd(pd)}</h2><b class="num" style="font-size:19px">${usd(d.s.total)}</b></div>
        <div class="rows">${row('base', d.baseName, d.base)}${row('tips', d.tipsName, d.tips)}</div>
        <p class="note" style="padding:8px 2px 0">${n > 1 ? `Pays in ${n} days for` : n === 1 ? 'Pays tomorrow for' : n === 0 ? 'Pays today for' : 'Paid for'} ${plural(d.s.n, 'trip')}, ${md(wk)} to ${md(shift(wk, 6))}.</p></section>`;
    }).join('');
  }

  function insights() {
    const seg = (v, l) => `<button class="chip" data-act="range" data-r="${v}" aria-pressed="${range === v}">${l}</button>`;
    const from = range === 'week' ? weekOf(today()) : range === 'month' ? shift(today(), -27) : '0000-01-01';
    const s = sum(from, '9999-12-31');
    const head = `${top('Insights')}<div class="chips">${seg('week', 'This week')}${seg('month', 'Last 4 weeks')}${seg('all', 'All time')}</div>`;
    if (!s.n) return head + '<p class="empty">No trips in this period. Pick a longer one, or upload screenshots.</p>';

    const wait = s.span - s.active;
    const hours = s.span ? `<section class="card"><p class="lead">You make ${usd(s.perActive)} an hour while working, ${usd(s.perOut)} counting the wait between trips.</p>
      <div class="bars num" style="margin-top:16px">${bar('Active hour', usd(s.perActive), 1, `${dur(s.active)} shopping and delivering`)}${bar('Hour out', usd(s.perOut), s.perOut / s.perActive, `${dur(s.span)} from first trip to last drop`, 'dim')}</div>
      <p class="note" style="margin-top:14px">${Math.round(wait / s.span * 100)}% of your time out was between trips. Active time is an estimate: Spark's shopping estimate plus pickup to last drop.</p></section>` : '';

    const mix = [['Base', s.base, 'c-base'], ['Tips', s.tips, 'c-tips'], ['Incentives', s.inc, 'c-inc']].filter(m => m[1] > 0);
    const mixB = `<section class="card"><div class="head" style="margin:0"><h2>Where the money came from</h2></div><div class="mix" role="img" aria-label="${mix.map(m => m[0] + ' ' + usd(m[1])).join(', ')}">${mix.map(m => { const p = m[1] / s.total; return `<i class="${m[2]}" style="flex:${m[1]} 0 0">${p > .13 ? Math.round(p * 100) + '%' : ''}</i>`; }).join('')}</div>
      <dl class="sums num">${mix.map(m => `<dt><i class="dot ${m[2]}"></i>${m[0]}</dt><dd>${usd(m[1])}</dd>`).join('')}<dt><b>Total</b></dt><dd>${usd(s.total)}</dd><dt>Average per trip</dt><dd>${usd(s.total / s.n)}</dd></dl></section>`;

    const group = key => { const g = {}; s.list.forEach(t => { const k = key(t); if (k) (g[k] = g[k] || []).push(t); }); return Object.entries(g).map(([k, l]) => { const q = sum('0', '9', l); return { k, n: l.length, avg: q.total / l.length, tip: q.tips / l.length, hr: q.perActive, tot: q.total }; }); };
    const stores = group(t => t.store).filter(g => g.hr).sort((a, b) => b.hr - a.hr);
    const storeB = stores.length ? `<section class="card"><h2 style="margin-bottom:4px">Stores by active hour</h2><p class="note" style="margin-bottom:14px">${stores.length > 1 ? `${esc(stores[0].k)} pays best for your time so far.` : 'Add trips from another store to compare.'}</p>
      <div class="bars num">${stores.map(g => bar(esc(g.k), usd(g.hr), g.hr / stores[0].hr, `${plural(g.n, 'trip')}, ${usd(g.avg)} average`)).join('')}</div></section>` : '';

    const BL = [['Before 11 AM', 0, 660], ['11 AM to 2 PM', 660, 840], ['2 to 5 PM', 840, 1020], ['After 5 PM', 1020, 3000]];
    const gt = group(t => { const b = t.pickup != null && BL.find(b => t.pickup >= b[1] && t.pickup < b[2]); return b && b[0]; });
    const times = BL.map(b => gt.find(g => g.k === b[0])).filter(Boolean), tm = Math.max(...times.map(g => g.avg), 1);
    const timeB = times.length > 1 ? `<section class="card"><h2 style="margin-bottom:14px">Average trip by pickup time</h2><div class="bars num">${times.map(g => bar(g.k, usd(g.avg), g.avg / tm, `${plural(g.n, 'trip')}, ${usd(g.tip)} average tip`)).join('')}</div></section>` : '';

    const wd = {}; Object.keys(s.days).forEach(d => { const k = D(d).getDay(); (wd[k] = wd[k] || []).push(sum(d, d).total); });
    const wl = [1, 2, 3, 4, 5, 6, 0].filter(k => wd[k]).map(k => ({ k: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][k], n: wd[k].length, avg: wd[k].reduce((a, b) => a + b, 0) / wd[k].length }));
    const wm = Math.max(...wl.map(g => g.avg), 1);
    const dayB = wl.length > 1 && range !== 'week' ? `<section class="card"><h2 style="margin-bottom:14px">Average day by weekday</h2><div class="bars num">${wl.map(g => bar(g.k, usd(g.avg), g.avg / wm, plural(g.n, 'day'))).join('')}</div></section>` : '';

    const none = s.list.filter(t => !t.tips).length, best = s.list.slice().sort((a, b) => b.tips - a.tips)[0];
    const sizes = group(t => { const all = t.stops.flatMap(x => x.tags).filter(x => / order$/.test(x)); return all.length === 1 ? all[0] : all.length ? 'Multi-stop' : null; }).sort((a, b) => b.tip - a.tip);
    const tipB = `<section class="card"><h2 style="margin-bottom:12px">Tips</h2><dl class="sums num"><dt>Average tip</dt><dd>${usd(s.tips / s.n)}</dd><dt>Trips with no tip</dt><dd>${none} of ${s.n}</dd>${best.tips ? `<dt>Best tip</dt><dd>${usd(best.tips)}</dd>` : ''}${sizes.length > 1 ? sizes.map(g => `<dt>${g.k} average</dt><dd>${usd(g.tip)}</dd>`).join('') : ''}</dl></section>`;

    const ded = s.miles * S.settings.mileRate;
    const carB = `<section class="card"><h2 style="margin-bottom:${s.miles || s.gas ? 12 : 4}px">Car</h2>${s.miles || s.gas ? `<dl class="sums num"><dt>Miles logged</dt><dd>${s.miles.toLocaleString()}</dd>${s.miles ? `<dt>Mileage deduction estimate</dt><dd>${usd(ded)}</dd><dt>Earned per mile</dt><dd>${usd(s.milesPay / s.miles)}</dd>` : ''}${s.gas ? `<dt>Gas</dt><dd>${usd(s.gas)}</dd><dt>Left after gas</dt><dd>${usd(s.total - s.gas)}</dd>` : ''}</dl><p class="note" style="margin-top:10px">Uses ${S.settings.mileRate}¢ a mile and only the days you logged.</p>` : '<p class="note">Log your miles each day to see pay per mile and a mileage deduction estimate.</p><button class="link" data-act="miles">Log miles</button>'}</section>`;
    const small = s.n < 20 ? `<p class="note">Based on ${plural(s.n, 'trip')}. Comparisons get steadier once you have 20 or more.</p>` : '';
    return head + hours + mixB + storeB + timeB + dayB + tipB + carB + small;
  }
  const bar = (l, v, p, sub, cls) => `<div class="bar"><div class="lab"><b>${l}</b><b>${v}</b></div><div class="track"><i class="${cls || ''}" style="width:${Math.max(1, p * 100).toFixed(1)}%"></i></div><small>${sub}</small></div>`;

  function render(keep) {
    $('#view').innerHTML = { home, trips, pay, insights }[tab]();
    document.querySelectorAll('#tabs [data-tab]').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    if (!keep) scrollTo(0, 0);
  }

  /* ================= sheets ================= */
  const sheet = $('#sheet');
  function open(title, html, onClose) {
    sheetOnClose = onClose || null;
    $('#sheet-body').innerHTML = `<div class="sheet-head"><h2 id="sheet-title" tabindex="-1">${title}</h2><button class="icon" data-act="close" aria-label="Close">${ICON.x}</button></div>${html}`;
    if (!sheet.open) { sheet.showModal(); document.body.style.overflow = 'hidden'; }
    sheet.scrollTop = 0; $('#sheet-title').focus({ preventScroll: true });
  }
  const close = () => sheet.open && sheet.close();
  sheet.addEventListener('close', () => { document.body.style.overflow = ''; const f = sheetOnClose; sheetOnClose = null; if (f) f(); });
  sheet.addEventListener('cancel', e => { if (importing) e.preventDefault(); });
  sheet.addEventListener('click', e => { if (e.target === sheet && !importing && !$('#sheet form') && !$('#review')) close(); });
  let toastT;
  function toast(m) { const t = $('#toast'); (sheet.open ? sheet : document.body).append(t); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }

  function tripSheet(id) {
    const t = S.trips.find(x => x.id === id); if (!t) return close();
    const st = tipState(t), m = minutes(t);
    const when = new Date(deadline(t)).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const li = (time, title, sub, tall) => `<li class="${tall ? 'tall' : ''}"><time class="num">${time == null ? '' : hm(time)}</time><i></i><div>${title}${sub ? `<small>${sub}</small>` : ''}</div></li>`;
    open(esc(t.store || 'Trip'), `<div class="card"><div class="big">${usd(total(t))}</div>
      <p class="note" style="margin:6px 0 14px">${wmd(t.date)}${t.trip ? `, trip #${esc(t.trip)}` : ''}${m ? `, about ${dur(m)}, ${usd(total(t) / m * 60)} an hour` : ''}</p>
      <dl class="sums num"><dt><i class="dot c-base"></i>Base</dt><dd>${usd(t.base)}</dd><dt><i class="dot c-tips"></i>Tip</dt><dd>${usd(t.tips)}</dd></dl>
      ${t.extra ? `<p class="note" style="margin-top:10px">Base includes a ${usd(t.extra)} trip incentive.</p>` : ''}
      ${t.tipWas != null && t.tipWas !== t.tips ? `<p class="note" style="margin-top:10px">Tip changed from ${usd(t.tipWas)}.</p>` : ''}</div>
      ${st !== 'final' ? `<div class="alert"><b>${st === 'pending' ? `Tip can change until ${when}` : 'Is this tip final?'}</b>${st === 'pending' ? 'Upload a new screenshot after that and this trip updates itself.' : 'The 24 hours ended ' + when + '.'}
        <div class="btns"><button class="btn" data-act="tip-ok" data-id="${t.id}">${usd(t.tips)} is final</button><button class="btn" data-act="edit" data-id="${t.id}">Change it</button></div></div>` : ''}
      ${t.pickup != null ? `<ol class="line">${t.shop ? li(startOf(t), 'Started shopping', `Estimated, ${t.shop} min shop`, 1) : ''}${li(t.pickup, 'Picked up', '')}${t.stops.map((s, i) => li(s.time, (t.stops.length > 1 ? 'Stop ' + (i + 1) : 'Delivered'), esc(s.tags.join(', ')), s.tags.length > 0)).join('')}</ol>` : ''}
      <div class="btns"><button class="btn" style="background:var(--card)" data-act="edit" data-id="${t.id}">Edit trip</button><button class="btn bad" style="background:var(--card)" data-act="del-trip" data-id="${t.id}">Delete</button></div>`, () => render(true));
  }

  const f = (name, label, val, type, extra, fix) => `<label class="field${fix ? ' fix' : ''}"><span>${label}</span><input name="${name}" type="${type || 'text'}" value="${esc(val)}" ${type === 'text' || !type ? 'autocomplete="off"' : ''} ${extra || ''}></label>`;
  const M = 'inputmode="decimal" placeholder="0.00"';
  let draft = null, draftDone = null;
  function editSheet(t, done, title) {
    draft = JSON.parse(JSON.stringify(t)); draftDone = done;
    const bad = new Set(t.problems || []), s = t.stops.length ? t.stops : [{ time: null, tags: [] }];
    const stores = [...new Set(S.trips.map(x => x.store).filter(Boolean))];
    open(title, `<form data-form="trip" novalidate>${bad.size ? `<div class="alert"><b>Check the ${[...bad].join(', ')}</b>The screenshot was hard to read there. Everything else came through.</div>` : ''}
      <div class="two">${f('base', 'Base, incentive included', plain(t.base), 'text', M, bad.has('base pay') || bad.has('total'))}${f('tips', 'Tip', plain(t.tips), 'text', M, bad.has('tip') || bad.has('total'))}</div>
      <p class="note">Trip total <b class="num" id="calc">${usd((t.base || 0) + (t.tips || 0))}</b>${t.total != null ? `. The screenshot says ${usd(t.total)}.` : ''}</p>
      ${f('store', 'Store', t.store || '', 'text', 'list="stores" placeholder="Walmart #124"')}<datalist id="stores">${stores.map(x => `<option>${esc(x)}</option>`).join('')}</datalist>
      <div class="two">${f('date', 'Date', t.date || today(), 'date', `max="${shift(today(), 1)}"`, bad.has('date'))}${f('shop', 'Shopping minutes', t.shop == null ? '' : t.shop, 'text', 'inputmode="numeric"')}</div>
      <div class="two">${f('pickup', 'Picked up', t24(t.pickup), 'time', '', bad.has('pickup time'))}${s.map((x, i) => f('stop' + i, s.length > 1 ? 'Stop ' + (i + 1) : 'Delivered', t24(x.time), 'time', '', bad.has('delivery time'))).join('')}</div>
      <label class="check"><input type="checkbox" name="final" ${t.date && tipState(t) === 'final' ? 'checked' : ''}>Tip is final</label>
      <p class="err" id="err" role="alert"></p><div class="btns foot"><button class="btn main">Save trip</button></div></form>`, () => { draft = null; if (!reviewing) render(true); });
  }
  function readTrip(form) {
    const v = n => form.elements[n].value.trim(), t = draft;
    const base = cents(v('base')), tips = v('tips') === '' ? 0 : cents(v('tips'));
    if (base == null) return 'Enter the base pay, like 10.00.';
    if (tips == null) return 'The tip needs to be an amount, like 5.00.';
    if (base !== t.base) delete t.extra;
    if (!v('date')) return 'Pick the date of the trip.';
    if (tips !== t.tips && t.id && !t.isNew) { t.tipWas = t.tips; }
    Object.assign(t, { base, tips, incentive: 0, date: v('date'), store: v('store'), shop: parseInt(v('shop'), 10) || 0, pickup: un24(v('pickup')) });
    if (!t.stops.length) t.stops = [{ time: null, tags: [], order: null, status: null }];
    let prev = t.pickup;
    t.stops.forEach((s, i) => { s.time = un24(v('stop' + i)); if (s.time != null && prev != null && s.time < prev && prev - s.time > 720) s.time += 1440; if (s.time != null) prev = s.time; delete s.bad; });
    if (t.pickup != null && lastStop(t) >= 0 && lastStop(t) < t.pickup) return 'The delivery time is before the pickup time.';
    t.tipFinal = form.elements.final.checked; if (!t.tipFinal) t.tipSeen = 0;
    delete t.problems; delete t.total;
    return t;
  }

  function daySheet(date) {
    const s = sum(date, date), x = S.days[date] || {};
    open(wmd(date), `${s.n ? `<div class="card"><div class="big" style="margin-bottom:12px">${usd(s.total)}</div>${road(s.list)}${dayStats(s)}</div><div class="rows">${s.list.map(t => tripRow(t)).join('')}</div>` : '<p>No trips on this day.</p>'}
      <div class="rows">${milesRow(date, s)}</div>`, () => render(true));
  }

  function milesSheet(date) {
    const x = S.days[date] || {}, past = Object.keys(S.days).filter(d => d < date && S.days[d].odoEnd).sort().pop();
    const start = x.odoStart || (!x.miles && past ? S.days[past].odoEnd : '');
    open('Miles for the day', `<form data-form="miles" data-was="${S.days[date] ? date : ''}">${f('date', 'Date', date, 'date', `max="${today()}"`)}
      ${f('miles', 'Miles driven', x.miles || '', 'text', 'inputmode="decimal" placeholder="0"')}
      <fieldset style="border:0;padding:0;min-width:0"><legend style="padding:0;margin-bottom:8px">Or use your odometer</legend><div class="two">${f('odoStart', 'Start', start, 'text', 'inputmode="decimal"')}${f('odoEnd', 'End', x.odoEnd || '', 'text', 'inputmode="decimal"')}</div></fieldset>
      ${f('gas', 'Gas bought (optional)', x.gas ? plain(x.gas) : '', 'text', M)}
      <p class="err" id="err" role="alert"></p><div class="btns foot"><button class="btn main">Save miles</button></div></form>`, () => render(true));
  }

  function depositSheet(wk, k) {
    const d = deposits(wk), p = (S.pays[wk] || {})[k], exp = d[k], name = k === 'base' ? d.baseName : d.tipsName;
    const n = d.s.open;
    open(name, `<form data-form="deposit" data-w="${wk}" data-k="${k}"><p>Your trips from ${md(wk)} to ${md(shift(wk, 6))} add up to <b class="num">${usd(exp)}</b>.${k === 'tips' && n ? ` ${plural(n, 'tip')} may still change.` : ''}</p>
      <div class="two">${f('amount', 'Amount received', plain(p ? p.amount : exp), 'text', M)}${f('on', 'Date', p ? p.on : payday(wk) <= today() ? payday(wk) : today(), 'date')}</div><p class="err" id="err" role="alert"></p>
      <div class="btns"><button class="btn main">Mark received</button>${p ? `<button type="button" class="btn bad" data-act="unpay" data-w="${wk}" data-k="${k}">Undo</button>` : ''}</div></form>`, () => render(true));
  }

  function incentiveSheet(id) {
    const x = S.incentives.find(i => i.id === id) || { amount: null, start: today(), end: today(), target: 0, done: null, earned: today() };
    open(id ? 'Edit incentive' : 'Add an incentive', `<form data-form="incentive" data-id="${id || ''}"><p class="note">For bonuses like "Earn $200 after 20 trips". Extra pay on a single trip is already in that trip's base.</p>
      <div class="two">${f('amount', 'Amount', plain(x.amount), 'text', M)}${f('name', 'Name (optional)', x.name || '', 'text', 'placeholder="Weekend bonus"')}</div>
      <label class="check"><input type="checkbox" name="got" ${x.earned ? 'checked' : ''}>I earned this</label>
      <div data-if="got" ${x.earned ? '' : 'hidden'}>${f('earned', 'Earned on', x.earned || (x.end < today() ? x.end : today()), 'date')}</div>
      <div data-if="not" ${x.earned ? 'hidden' : ''}><div style="display:grid;gap:16px"><div class="two">${f('done', 'Trips done', x.done == null ? '' : x.done, 'text', 'inputmode="numeric" placeholder="0"')}${f('target', 'Trips needed', x.target || '', 'text', 'inputmode="numeric" placeholder="20"')}</div>
      <div class="two">${f('start', 'Starts', x.start, 'date')}${f('end', 'Ends', x.end, 'date')}</div></div></div>
      <p class="err" id="err" role="alert"></p>
      <div class="btns foot"><button class="btn main">Save incentive</button>${id ? `<button type="button" class="btn bad" data-act="del-inc" data-id="${id}">Delete</button>` : ''}</div></form>`, () => render(true));
  }
  function earnedSheet(id) {
    const x = S.incentives.find(i => i.id === id), day = x.end < today() ? x.end : today();
    open('Nice work', `<form data-form="earned" data-id="${id}"><p>This adds the bonus to your pay for the week you earned it.</p>
      <div class="two">${f('amount', 'Amount', plain(x.amount), 'text', M)}${f('earned', 'Earned on', day, 'date', `max="${today()}"`)}</div><p class="err" id="err" role="alert"></p>
      <button class="btn main">Add to my pay</button></form>`, () => render(true));
  }

  function addSheet() {
    open('Add', `<div class="rows"><button class="row" data-act="paste"><b>Paste a screenshot</b><span></span><small>The one you just copied.</small></button>
      <button class="row" data-act="pick"><b>Choose photos</b><span></span><small>Trips or Spark's Incentives screen, one or many.</small></button>
      <button class="row" data-act="miles"><b>Log today's miles</b><span></span><small>Total miles or odometer readings. You can change the day.</small></button>
      <button class="row" data-act="manual"><b>Enter a trip by hand</b><span></span><small>For when you don't have a screenshot.</small></button>
      <button class="row" data-act="incentive"><b>Add an incentive</b><span></span><small>One you earned, or one you're working toward.</small></button></div>`);
  }

  function settingsSheet() {
    const s = S.settings, sel = (n, l, o) => `<label class="field"><span>${l}</span><select name="${n}">${o.map(([v, t]) => `<option value="${v}" ${String(s[n]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
    open('Settings', `<form data-form="settings">${f('goal', 'Weekly goal', s.goal ? s.goal / 100 : '', 'text', 'inputmode="decimal" placeholder="No goal"')}
      ${sel('weekStart', 'Pay week', [[1, 'Monday to Sunday'], [0, 'Sunday to Saturday']])}
      ${sel('incentiveWith', 'Bonus incentives arrive with', [['base', 'Base pay deposit'], ['tips', 'Tips deposit']])}
      ${f('mileRate', 'Mileage rate, cents per mile', s.mileRate, 'text', 'inputmode="decimal"')}
      ${sel('theme', 'Appearance', [['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']])}
      <button class="btn main">Save settings</button></form>
      <section><h2 style="margin-bottom:4px">Your data</h2><p class="note" style="margin-bottom:12px">${plural(S.trips.length, 'trip')} stored only on this phone. ${S.backup ? 'Last backup ' + md(iso(new Date(S.backup))) + '.' : 'Not backed up yet.'}</p>
      <div class="rows"><button class="row" data-act="backup"><b>Save a backup</b><span></span><small>One file you can keep in Files or iCloud.</small></button><button class="row" data-act="restore"><b>Restore a backup</b><span></span><small>Adds its trips to what's here.</small></button>
      <button class="row" data-act="csv"><b>Export a spreadsheet</b><span></span><small>Every trip as a CSV, for taxes.</small></button><button class="row" data-act="erase"><b style="color:var(--bad)">Erase everything</b><span></span><small>Removes all trips from this phone.</small></button></div></section>`, () => render(true));
  }

  function confirmSheet(title, text, label, fn) {
    open(title, `<p>${text}</p><div class="btns"><button class="btn" style="background:var(--card)" data-act="close">Keep</button><button class="btn bad" style="background:var(--card)" id="yes">${label}</button></div>`, () => render(true));
    $('#yes').onclick = () => { fn(); save(); close(); };
  }

  /* ================= screenshots ================= */
  let idle, importing = false, reviewing = false, batch = [];
  function shotTime(file) {
    const m = /(\d{4})[-_.]?(\d{2})[-_.]?(\d{2})\D{1,5}?(\d{1,2})[._:-]?(\d{2})[._:-]?(\d{2})?\s*_?\s*(AM|PM)?/i.exec(file.name || '');
    if (m && +m[1] > 2015 && +m[2] < 13) {
      let h = +m[4]; if (m[7]) h = h % 12 + (/p/i.test(m[7]) ? 12 : 0);
      const t = new Date(+m[1], m[2] - 1, +m[3], h, +m[5]).getTime();
      if (t <= Date.now() + 6e4) return t;
    }
    return Math.min(file.lastModified || Date.now(), Date.now());
  }
  const orders = t => t.stops.map(s => s.order).filter(Boolean);
  const same = (a, b) => { const o = orders(a), q = orders(b); return o.some(x => q.includes(x)) || (!!a.trip && a.trip === b.trip && a.date === b.date && (!o.length || !q.length)); };

  async function importShots(files) {
    files = [...files]; if (!files.length || importing) return;
    importing = true; clearTimeout(idle); batch = []; let stopped = false;
    open('Reading screenshots', `<div class="prog"><i style="width:3%"></i></div><p id="p-text">${files.length > 1 ? `1 of ${files.length}` : 'One moment'}</p><p class="note" id="p-note">The first time takes longer while the reader loads.</p><div class="btns"><button class="btn" style="background:var(--card)" id="p-stop">Stop</button></div>`);
    $('#p-stop').onclick = () => { stopped = true; $('#p-text').textContent = 'Stopping after this one'; };
    let engineFail = false;
    for (let i = 0; i < files.length && !stopped; i++) {
      if ($('#p-text')) $('#p-text').textContent = `${i + 1} of ${files.length}`;
      const it = { url: URL.createObjectURL(files[i]), seen: shotTime(files[i]), name: files[i].name };
      try {
        await Reader.engine();
        try { it.t = await Reader.read(files[i]); } catch (e) { it.t = null; }
      } catch (e) { engineFail = true; URL.revokeObjectURL(it.url); break; }
      batch.push(it);
      const b = $('.prog i'); if (b) b.style.width = (i + 1) / files.length * 100 + '%';
    }
    importing = false;
    if (engineFail && !batch.length) {
      open('The reader didn\'t load', `<p>It needs a connection the first time, then works offline. Check your signal and try again.</p><div class="btns"><button class="btn main" data-act="pick">Try again</button></div>`);
      return;
    }
    if (!batch.length) return close();
    prep(); review(); idle = setTimeout(() => Reader.stop(), 60000);
  }

  function prep() {
    const seen = [];
    const used = new Set(), ready = [];
    batch.slice().sort((a, b) => b.seen - a.seen).forEach(it => {
      if (!it.t || !it.t.incentives) return;
      it.kind = 'inc'; const mine = new Set();
      it.incs = it.t.incentives.map(n => {
        if (!n.sure) return { n, state: 'unsure' };
        const eq = o => !mine.has(o) && o.amount === n.amount && o.target === n.target && o.start === n.start && o.end === n.end;
        const twin = ready.find(eq); if (twin) { mine.add(twin); return { n, state: 'repeat' }; }
        ready.push(n); mine.add(n);
        const old = S.incentives.find(o => !used.has(o) && eq(o)); if (old) used.add(old);
        const hit = n.done != null && n.done >= n.target, day = iso(new Date(it.seen));
        n.earned = hit ? (day < n.start ? n.start : day > n.end ? n.end : day) : null;
        if (old && (old.earned || n.done == null || (n.done <= (old.done || 0) && !hit && old.done != null))) return { n, old, state: 'same' };
        return { n, old, state: old ? 'update' : 'new' };
      });
    });
    batch.forEach(it => {
      if (it.kind === 'inc') return;
      if (!it.t || !it.t.found) { it.kind = 'fail'; return; }
      const r = it.t;
      it.trip = { id: uid(), isNew: true, trip: r.trip, date: r.date, pickup: r.pickup, store: r.store || '', address: r.address || '', shop: r.shop || 0,
        base: r.base, tips: r.tips || 0, incentive: r.incentive || 0, total: r.total, stops: r.stops, tipSeen: it.seen, tipFinal: false, problems: r.problems.slice() };
      fold(it.trip);
      const dup = seen.find(x => same(x.trip, it.trip));
      if (dup) { if (it.seen >= dup.seen && it.trip.problems.length <= dup.trip.problems.length) { dup.kind = 'repeat'; } else { it.kind = 'repeat'; return; } }
      seen.push(it);
      const old = S.trips.find(t => same(t, it.trip));
      if (old) {
        it.old = old; const n = it.trip;
        const changed = ['base', 'tips', 'incentive'].filter(k => old[k] !== n[k]);
        it.stale = it.seen < (old.tipSeen || 0);
        it.kind = it.stale || (!changed.length && !n.problems.length) ? 'same' : 'update'; it.changed = changed;
      } else it.kind = 'new';
    });
  }

  function review() {
    reviewing = true;
    const live = batch.filter(b => b.kind === 'new' || b.kind === 'update'), bad = live.filter(b => b.trip.problems.length || b.trip.date == null || b.trip.base == null);
    const incs2 = batch.flatMap(b => b.incs || []), incLive = incs2.filter(x => x.state === 'new' || x.state === 'update');
    const line = (b, i) => {
      const img = `<img src="${b.url}" alt="">`;
      if (b.kind === 'inc') return b.incs.length ? b.incs.map(({ n, old, state }) => `<div class="shotrow">${img}<b class="t">${esc(incName(n))}</b><b class="t num">${usd(n.amount)}</b><small class="s note num">${n.start ? `Incentive, ${md(n.start)} to ${md(n.end)}` : 'Incentive'}<br>${state === 'unsure' ? '<span class="pend">Hard to read. Add it by hand with +</span>' : state === 'repeat' ? 'Same incentive twice in this upload. Skipped.' : state === 'same' ? 'Already saved, nothing changed.' : n.earned ? 'Earned. Adds to your pay.' : `${old && old.done != null ? old.done + ' → ' : ''}${n.done == null ? '?' : n.done} of ${n.target} trips`}</small></div>`).join('')
        : `<div class="shotrow">${img}<b class="t">Incentives screen</b><span></span><small class="s note">No trip-count bonuses on it. Per-trip extras are already in your base pay.</small></div>`;
      if (b.kind === 'fail') return `<button class="shotrow" data-act="fix-shot" data-i="${i}">${img}<b class="t">Couldn't read this one</b><span></span><small class="s note">Tap to enter it by hand.</small></button>`;
      const t = b.trip; let sub;
      if (t.problems.length) sub = `<span class="pend">Check the ${t.problems.join(', ')}</span>`;
      else if (b.kind === 'repeat') sub = 'Same trip twice in this upload. Skipped.';
      else if (b.kind === 'same') sub = b.stale ? 'You have a newer version. Skipped.' : 'Already saved, nothing changed.';
      else if (b.kind === 'update') sub = b.changed.map(k => `${{ base: 'Base', tips: 'Tip', incentive: 'Incentive' }[k]} ${usd(b.old[k])} → ${usd(t[k])}`).join(', ') || 'Updated';
      else sub = `Base ${usd(t.base)}, tip ${t.tips ? usd(t.tips) : 'none'}`;
      return `<button class="shotrow" data-act="fix-shot" data-i="${i}">${img}<b class="t">${esc(t.store || 'Store not set')}</b><b class="t num">${usd((t.base || 0) + t.tips + t.incentive)}</b><small class="s note num">${t.date ? wmd(t.date) : 'No date'}${t.pickup != null ? ', ' + hm(t.pickup) : ''}<br>${sub}</small></button>`;
    };
    const sumNew = live.reduce((a, b) => a + (b.trip.base || 0) + b.trip.tips + b.trip.incentive, 0);
    const order = batch.map((b, i) => [b, i]).sort((x, y) => (rank(x[0]) - rank(y[0])) || (x[0].trip && y[0].trip ? byTime(x[0].trip, y[0].trip) : 0));
    const what = [live.length && plural(live.length, 'trip'), incLive.length && plural(incLive.length, 'incentive')].filter(Boolean).join(' and ');
    open(live.length ? `${plural(live.length, 'trip')}, ${usd(sumNew)}` : incLive.length ? plural(incLive.length, 'incentive') : 'Nothing new here', `<div id="review" style="display:contents">
      ${bad.length ? `<div class="alert"><b>${plural(bad.length, 'trip')} to check</b>Tap ${bad.length === 1 ? 'it' : 'each one'} to fix the part that was hard to read.</div>` : ''}
      <div class="rows">${order.map(([b, i]) => line(b, i)).join('')}</div>
      <div class="btns foot">${what ? `<button class="btn main" data-act="save-batch">Save ${what}</button>` : '<button class="btn main" data-act="close">Done</button>'}</div></div>`, endReview);
  }
  const rank = b => b.kind === 'fail' ? 0 : b.kind === 'inc' ? 1.5 : b.trip.problems.length ? 1 : b.kind === 'new' || b.kind === 'update' ? 2 : 3;
  function endReview() {
    // tips seen again after the 24 hours count as confirmed even when nothing changed
    batch.forEach(b => { if (b.kind === 'same' && !b.stale) b.old.tipSeen = Math.max(b.old.tipSeen || 0, b.seen); URL.revokeObjectURL(b.url); });
    save(); reviewing = false; batch = []; render();
  }
  function saveBatch(el) {
    const live = batch.filter(b => b.kind === 'new' || b.kind === 'update');
    const bad = live.filter(b => b.trip.base == null || b.trip.date == null || b.trip.problems.length);
    if (bad.length) { toast(`Check the ${plural(bad.length, 'marked trip')} first`); return; }
    live.forEach(b => {
      const n = b.trip; delete n.problems; delete n.total; delete n.isNew;
      if (b.old) {
        if (n.tips !== b.old.tips) n.tipWas = b.old.tips;
        n.id = b.old.id; n.stops.forEach((s, i) => { const o = b.old.stops[i]; if (o) { s.order = s.order || o.order; if (s.time == null) s.time = o.time; } });
        if (b.old.stops.length > n.stops.length) n.stops = b.old.stops;
        ['store', 'address', 'shop', 'trip'].forEach(k => { if (!n[k]) n[k] = b.old[k]; }); if (n.pickup == null) n.pickup = b.old.pickup;
        S.trips[S.trips.findIndex(t => t.id === b.old.id)] = n; b.old = n;
      } else S.trips.push(n);
    });
    let ni = 0;
    batch.forEach(b => (b.incs || []).forEach(({ n, old, state }) => {
      if (state === 'new') { S.incentives.push({ id: uid(), name: '', amount: n.amount, target: n.target, done: n.done, start: n.start, end: n.end, earned: n.earned, missed: false }); ni++; }
      if (state === 'update') { Object.assign(old, { done: n.done, earned: n.earned || old.earned, missed: false }); ni++; }
    }));
    tab = 'home'; homeWeek = null; close(); toast('Saved ' + [live.length && plural(live.length, 'trip'), ni && plural(ni, 'incentive')].filter(Boolean).join(' and '));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
  function fixShot(i) {
    const b = batch[i];
    const t = b.trip || { id: uid(), isNew: true, trip: null, date: today(), pickup: null, store: '', address: '', shop: 0, base: null, tips: 0, incentive: 0, stops: [], tipSeen: b.seen, tipFinal: false };
    editSheet(t, n => { b.trip = Object.assign(n, { problems: [] }); if (b.kind !== 'update') b.kind = b.old ? 'update' : 'new'; if (b.old) b.changed = ['base', 'tips', 'incentive'].filter(k => b.old[k] !== n[k]); review(); }, 'Check this trip');
    sheetOnClose = () => { draft = null; setTimeout(review, 0); };
  }

  /* ================= files ================= */
  async function give(name, text, type) {
    const file = new File([text], name, { type });
    if (/iPhone|iPad|iPod|Android/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return true;
  }
  function csv() {
    const q = v => { v = String(v == null ? '' : v); if (/^[=+@-]/.test(v) && isNaN(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = [['Date', 'Trip', 'Store', 'Picked up', 'Last delivery', 'Stops', 'Active minutes', 'Base', 'Tip', 'Incentive', 'Total', 'Tip status', 'Pay date']];
    S.trips.slice().sort(byTime).forEach(t => rows.push([t.date, t.trip, t.store, t.pickup == null ? '' : hm(t.pickup), lastStop(t) < 0 ? '' : hm(lastStop(t)), t.stops.length, minutes(t) || '', plain(t.base), plain(t.tips), plain(t.incentive), plain(total(t)), { final: 'Final', pending: 'Can change', check: 'Unconfirmed' }[tipState(t)], payday(weekOf(t.date))]));
    S.incentives.forEach(x => { const d = earnedOn(x); if (d) rows.push([d, '', incName(x), '', '', '', '', '', '', plain(x.amount), plain(x.amount), '', payday(weekOf(d))]); });
    Object.keys(S.days).sort().forEach((d, i) => { const x = S.days[d]; if (!i) rows.push([], ['Date', 'Miles', 'Gas', 'Odometer start', 'Odometer end']); rows.push([d, x.miles || '', x.gas ? plain(x.gas) : '', x.odoStart || '', x.odoEnd || '']); });
    return give('triptally-trips.csv', rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
  }
  const okTrip = t => t && typeof t === 'object' && /^\d{4}-\d\d-\d\d$/.test(t.date) && [t.base, t.tips, t.incentive].every(Number.isFinite) && Array.isArray(t.stops);
  async function restore(file) {
    let d; try { d = JSON.parse(await file.text()); } catch (e) { /* handled below */ }
    if (!d || !Array.isArray(d.trips) || !d.trips.every(okTrip)) { toast("That isn't a TripTally backup file"); return; }
    d = shape(d); let n = 0; const empty = !S.trips.length;
    d.trips.forEach(t => {
      t.id = String(t.id || uid()).replace(/[^\w-]/g, '') || uid();
      t.stops = t.stops.map(s => ({ time: Number.isFinite(s.time) ? s.time : null, tags: Array.isArray(s.tags) ? s.tags.map(String) : [], order: s.order ? String(s.order) : null, status: s.status || null }));
      if (!Number.isFinite(t.pickup)) t.pickup = null; t.shop = Number(t.shop) || 0;
      if (!S.trips.some(x => x.id === t.id || same(x, t))) { S.trips.push(t); n++; }
    });
    const day = v => /^\d{4}-\d\d-\d\d$/.test(v) ? v : null;
    d.incentives.forEach(x => { x = { id: String(x.id).replace(/[^\w-]/g, ''), name: String(x.name || ''), amount: x.amount, target: Number(x.target) || 0, done: x.done == null ? null : Number(x.done) || 0, start: day(x.start), end: day(x.end), earned: day(x.earned), missed: !!x.missed }; if (Number.isFinite(x.amount) && x.start && x.end && !S.incentives.some(i => i.id === x.id)) S.incentives.push(x); });
    const num = v => Math.max(0, Number(v) || 0), days = {};
    Object.keys(d.days).forEach(k => { const x = d.days[k]; if (/^\d{4}-\d\d-\d\d$/.test(k) && x) days[k] = { miles: num(x.miles), gas: num(x.gas), odoStart: num(x.odoStart), odoEnd: num(x.odoEnd) }; });
    S.days = Object.assign({}, days, S.days); S.pays = Object.assign({}, d.pays, S.pays);
    if (empty) S.settings = Object.assign({}, DEF, d.settings);
    save(); theme(); close(); tab = 'home'; render(); toast(n ? `Restored ${plural(n, 'trip')}` : 'Those trips were already here');
  }
  function theme() { const t = S.settings.theme; if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; }

  /* ================= events ================= */
  const pick = () => { $('#shots').value = ''; $('#shots').click(); };
  // Must start straight from the tap: the phone shows its own Paste bubble and waits for it.
  function paste() {
    if (importing) return;
    if (!navigator.clipboard || !navigator.clipboard.read) { howTo(); return; }
    navigator.clipboard.read().then(async items => {
      const files = [];
      for (const it of items) {
        const type = it.types.find(t => t.startsWith('image/'));
        if (type) files.push(new File([await it.getType(type)], 'pasted.png', { type, lastModified: Date.now() }));
      }
      if (files.length) importShots(files); else howTo('There\'s no screenshot copied yet.');
    }).catch(() => howTo('Nothing was pasted. If your phone shows a Paste bubble, tap it.'));
  }
  function howTo(why) {
    open('Paste a screenshot', `${why ? `<p>${why}</p>` : ''}<ol class="steps"><li>Take the screenshot in Spark, then tap the small preview in the corner.</li><li>Tap Done or the check mark, then "Copy and Delete". It skips your photo library.</li><li>Open TripTally and tap Paste screenshot.</li></ol>
      <div class="btns"><button class="btn main" data-act="paste">Paste screenshot</button><button class="btn" style="background:var(--card)" data-act="pick">Choose photos</button></div>`);
  }
  // Android: screenshots sent from the Share menu wait here for the app to open
  async function takeShared() {
    if (!/[?&]shared/.test(location.search)) return;
    history.replaceState(null, '', location.pathname);
    try {
      const c = await caches.open('shared-triptally'), files = [];
      for (const k of await c.keys()) {
        const res = await c.match(k), b = await res.blob();
        files.push(new File([b], decodeURIComponent(res.headers.get('x-name') || 'shared.png'), { type: b.type, lastModified: +res.headers.get('x-time') || Date.now() }));
        await c.delete(k);
      }
      if (files.length) importShots(files);
    } catch (e) { toast('That share didn\'t come through. Try again.'); }
  }
  const ACT = {
    tab: e => { tab = e.dataset.tab; render(); }, add: addSheet, paste, close, settings: settingsSheet, pick,
    week: e => { homeWeek = e.dataset.w; render(true); }, range: e => { range = e.dataset.r; render(true); }, filter: e => { filter = e.dataset.f; render(true); },
    trip: e => tripSheet(e.dataset.id), day: e => daySheet(e.dataset.date), miles: e => milesSheet(e.dataset.date || today()), deposit: e => depositSheet(e.dataset.w, e.dataset.k), incentive: e => incentiveSheet(e.dataset.id),
    manual: () => editSheet({ id: uid(), isNew: true, trip: null, date: today(), pickup: null, store: '', address: '', shop: 0, base: null, tips: 0, incentive: 0, stops: [], tipSeen: 0, tipFinal: false }, n => { delete n.isNew; S.trips.push(n); save(); close(); toast('Saved trip'); }, 'Enter a trip'),
    edit: e => { const t = S.trips.find(x => x.id === e.dataset.id); editSheet(t, n => { S.trips[S.trips.indexOf(t)] = n; save(); tripSheet(n.id); toast('Saved trip'); }, 'Edit trip'); },
    'tip-ok': e => { S.trips.find(x => x.id === e.dataset.id).tipFinal = true; save(); tripSheet(e.dataset.id); toast('Tip confirmed'); },
    'keep-tips': () => { S.trips.forEach(t => { if (tipState(t) === 'check') t.tipFinal = true; }); save(); render(true); toast('Tips confirmed'); },
    'show-tips': () => { filter = 'open'; tab = 'trips'; render(); },
    'del-trip': e => { const t = S.trips.find(x => x.id === e.dataset.id); confirmSheet('Delete this trip?', `${esc(t.store)} on ${wmd(t.date)}, ${usd(total(t))}. This can't be undone.`, 'Delete trip', () => { S.trips = S.trips.filter(x => x !== t); }); },
    earned: e => earnedSheet(e.dataset.id), missed: e => { S.incentives.find(x => x.id === e.dataset.id).missed = true; save(); render(true); },
    plus: e => { const x = S.incentives.find(i => i.id === e.dataset.id); x.done = (x.done || 0) + 1; save(); if (x.done >= x.target) earnedSheet(x.id); else render(true); },
    'del-inc': e => { S.incentives = S.incentives.filter(x => x.id !== e.dataset.id); save(); close(); toast('Incentive deleted'); },
    unpay: e => { delete S.pays[e.dataset.w][e.dataset.k]; save(); close(); },
    'fix-shot': e => fixShot(+e.dataset.i), 'save-batch': saveBatch,
    backup: async () => { const was = S.backup; S.backup = Date.now(); if (await give(`triptally-backup-${today()}.json`, JSON.stringify(S), 'application/json')) { save(); toast('Backup ready'); } else S.backup = was; },
    restore: () => { $('#restore').value = ''; $('#restore').click(); }, csv,
    erase: () => confirmSheet('Erase everything?', `This removes all ${plural(S.trips.length, 'trip')} and settings from this phone. Save a backup first if you might want them.`, 'Erase everything', () => { S = shape({}); theme(); tab = 'home'; })
  };
  document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && ACT[b.dataset.act]) ACT[b.dataset.act](b); });
  document.addEventListener('input', e => {
    const fm = e.target.closest('[data-form=trip]'), c = $('#calc');
    if (e.target.name === 'got') { const fi = e.target.form; fi.querySelector('[data-if=got]').hidden = !e.target.checked; fi.querySelector('[data-if=not]').hidden = e.target.checked; }
    const mf = e.target.closest('[data-form=miles]');
    if (mf && /^odo/.test(e.target.name)) {
      const v = k => parseFloat(mf.elements[k].value.replace(/,/g, '')), a = v('odoStart'), b = v('odoEnd');
      if (b >= a) mf.elements.miles.value = Math.round((b - a) * 10) / 10;
    }
    if (mf && e.target.name === 'miles') mf.elements.odoEnd.value = '';
    if (fm && c) c.textContent = usd(['base', 'tips'].reduce((a, k) => a + (cents(fm.elements[k].value) || 0), 0));
  });
  const FORM = {
    trip: fm => { const r = readTrip(fm); if (typeof r === 'string') return r; const d = draftDone; draft = null; sheetOnClose = () => render(true); d(r); },
    miles: fm => {
      const n = k => { const v = fm.elements[k].value.replace(/,/g, '').trim(); return v === '' ? 0 : /^\d*\.?\d+$|^\d+\.$/.test(v) ? parseFloat(v) : NaN; };
      const date = fm.elements.date.value, a = n('odoStart'), b = n('odoEnd'), g = cents(fm.elements.gas.value) || 0;
      let m = n('miles');
      if (!date) return 'Pick the day.';
      if ([m, a, b].some(Number.isNaN)) return 'Miles need to be a number, like 62.';
      if (g < 0) return "Gas can't be negative.";
      if (a && b) { if (b < a) return 'The end reading is lower than the start.'; m = Math.round((b - a) * 10) / 10; }
      if (m > 1500) return `${mi(m)} in one day looks too high. Check the numbers.`;
      if (fm.dataset.was && fm.dataset.was !== date) delete S.days[fm.dataset.was];
      if (m || g || a) S.days[date] = { miles: m, gas: g, odoStart: a || 0, odoEnd: b || 0 }; else delete S.days[date];
      save(); close(); toast(m ? `Saved ${mi(m)}` : a ? 'Saved start reading' : 'Saved');
    },
    deposit: fm => { const a = cents(fm.elements.amount.value); if (a == null) return 'Enter the amount that reached your bank.'; const w = fm.dataset.w; (S.pays[w] = S.pays[w] || {})[fm.dataset.k] = { amount: a, on: fm.elements.on.value || today() }; save(); close(); toast('Marked received'); },
    incentive: fm => {
      const g = n => fm.elements[n].value.trim(), a = cents(g('amount')), got = fm.elements.got.checked, n = v => { const k = parseInt(g(v), 10); return isFinite(k) && k >= 0 ? k : null; };
      if (!a || a < 0) return 'Enter the incentive amount, like 200.00.';
      if (got && !g('earned')) return 'Pick the day you earned it.';
      if (!got && (!g('start') || !g('end'))) return 'Pick when it starts and ends.';
      if (!got && g('end') < g('start')) return 'The end date is before the start date.';
      const i = S.incentives.findIndex(y => y.id === fm.dataset.id), old = S.incentives[i];
      const x = Object.assign({}, old, { id: old ? old.id : uid(), name: g('name'), amount: a, target: n('target') || 0, done: n('done'), start: old || !got ? g('start') : g('earned'), end: old || !got ? g('end') : g('earned'), earned: got ? g('earned') : null, missed: false });
      if (i < 0) S.incentives.push(x); else S.incentives[i] = x; save(); close(); toast(got ? `${usd(a)} added to your pay` : 'Saved incentive');
    },
    earned: fm => {
      const a = cents(fm.elements.amount.value), d = fm.elements.earned.value, x = S.incentives.find(i => i.id === fm.dataset.id);
      if (!a || a < 0) return 'Enter the amount you earned.';
      if (!d) return 'Pick the day you earned it.';
      Object.assign(x, { amount: a, earned: d, missed: false }); if (x.target && x.done != null) x.done = Math.max(x.done, x.target); save(); close(); toast(`${usd(a)} added to your pay`);
    },
    settings: fm => {
      const g = n => fm.elements[n].value; S.settings = { goal: Math.max(0, cents(g('goal')) || 0), weekStart: +g('weekStart'), incentiveWith: g('incentiveWith'), mileRate: Math.max(0, parseFloat(g('mileRate')) || DEF.mileRate), theme: g('theme') };
      homeWeek = null; save(); theme(); close(); toast('Saved settings');
    }
  };
  document.addEventListener('submit', e => { const fm = e.target.closest('[data-form]'); if (!fm) return; e.preventDefault(); const r = FORM[fm.dataset.form](fm); if (r) { const x = $('#err'); if (x) { x.textContent = r; x.scrollIntoView({ block: 'center' }); } } });
  $('#shots').addEventListener('change', e => importShots(e.target.files));
  $('#restore').addEventListener('change', e => e.target.files[0] && restore(e.target.files[0]));
  addEventListener('paste', e => { const im = [...(e.clipboardData ? e.clipboardData.files : [])].filter(x => x.type.startsWith('image/')); if (im.length && !sheet.open) { e.preventDefault(); importShots(im); } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); const im = [...e.dataTransfer.files].filter(x => x.type.startsWith('image/')); if (im.length && !sheet.open) importShots(im); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !sheet.open) render(true); });

  render();
  takeShared();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(r => setTimeout(() => r.active && r.active.postMessage('warm'), 1500)).catch(() => {});
})();
