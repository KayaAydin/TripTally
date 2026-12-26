/* Reads a Spark trip screenshot on the device. Nothing is uploaded anywhere. */
(function () {
  'use strict';
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const SIZES = [1100, 1400];

  /* ---------- picture clean-up: every band becomes dark text on white ---------- */
  async function loadBitmap(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file); } catch (e) { /* fall through */ }
    }
    return new Promise((ok, no) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { ok(img); setTimeout(() => URL.revokeObjectURL(url), 2000); };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('not-an-image')); };
      img.src = url;
    });
  }

  function clean(bmp, W) {
    const scale = W / bmp.width, H = Math.round(bmp.height * scale);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, W, H);
    const im = g.getImageData(0, 0, W, H), d = im.data;
    const bg = new Uint8Array(H * 3), kind = new Uint8Array(H); // 1 header, 2 panel, 3 light
    const counts = new Uint16Array(4096);
    for (let y = 0; y < H; y++) {
      counts.fill(0); let best = 0, bi = 0;
      for (let x = 0; x < W; x += 2) {
        const i = (y * W + x) * 4, k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4;
        if (++counts[k] > best) { best = counts[k]; bi = i; }
      }
      const r = d[bi], gr = d[bi + 1], b = d[bi + 2];
      bg[y * 3] = r; bg[y * 3 + 1] = gr; bg[y * 3 + 2] = b;
      const share = best / (W / 2);
      if (share > 0.35) {
        if (b > 200 && r < 120 && gr < 160) kind[y] = 1;
        else if (b > 90 && b < 200 && r < 80 && gr < 100) kind[y] = 2;
        else if (r > 215 && gr > 215 && b > 215) kind[y] = 3;
      }
    }
    // the dark pay panel anchors the layout; the map above it is dropped
    let p0 = -1, p1 = -1, run = -1, gap = 0;
    for (let y = 0; y <= H; y++) {
      if (y < H && kind[y] === 2) { if (run < 0) run = y; gap = 0; }
      else if (run >= 0 && (++gap > 12 || y === H)) {
        const end = y - gap + 1; if (end - run > p1 - p0) { p0 = run; p1 = end; } run = -1; gap = 0;
      }
    }
    const keep = new Uint8Array(H).fill(1); let panel = p1 - p0 > 120;
    if (panel) for (let y = 0; y < p0; y++) keep[y] = kind[y] === 1 ? 1 : 0;
    for (let y = 0; y < H; y++) {
      const body = panel && y >= p1, r = bg[y * 3], gr = bg[y * 3 + 1], b = bg[y * 3 + 2];
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4; let v = 255;
        if (keep[y] && !(body && x < W * 0.1)) {
          const dist = Math.max(Math.abs(d[i] - r), Math.abs(d[i + 1] - gr), Math.abs(d[i + 2] - b));
          if (dist > 22) v = Math.max(0, 255 - dist * 1.7);
        }
        d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
      }
    }
    g.putImageData(im, 0, 0);
    if (!panel) return c;
    // close up the space the map left
    let h1 = 0; for (let y = 0; y < p0; y++) if (keep[y]) h1 = y + 1;
    const o = document.createElement('canvas'); o.width = W; o.height = h1 + 30 + (H - p0);
    const og = o.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, o.width, o.height);
    og.drawImage(c, 0, 0, W, h1, 0, 0, W, h1);
    og.drawImage(c, 0, p0, W, H - p0, 0, h1 + 30, W, H - p0);
    return o;
  }

  /* ---------- text -> trip ---------- */
  // Spark always prints cents, so "$718" is $7.18 with the dot missed. null = unreadable.
  const money = s => {
    const m = s.replace(/[Oo](?=[\d.,])/g, '0').replace(/([\d.,])[Oo]/g, '$10').match(/(-?)\s*[$S§]\s*(\d[\d.,\s]*\d)\s*$/);
    if (!m) return null;
    const digits = m[2].replace(/\D/g, '');
    if (digits.length < 3 || digits.length > 6) return null;
    if (/[.,]\s*\d$/.test(m[2])) return null;
    return (m[1] ? -1 : 1) * parseInt(digits, 10);
  };
  const clock = s => {
    const m = s.match(/(\d{1,2})\s*[:.;]\s*(\d{2})\s*([AaPp])\.?\s*[Mm]/);
    if (!m) return null;
    let h = +m[1] % 12; if (/p/i.test(m[3])) h += 12;
    return +m[2] < 60 ? h * 60 + +m[2] : null;
  };
  const pad = n => String(n).padStart(2, '0');
  const TAGS = [['apartment', 'Apartment'], ['bulky item', 'Bulky item'], ['heavy', 'Heavy item'], ['perishable', 'Perishable'],
    ['small order', 'Small order'], ['medium order', 'Medium order'], ['large order', 'Large order'], ['alcohol', 'Alcohol'],
    ['age restricted', 'Age restricted'], ['pharmacy', 'Pharmacy'], ['signature', 'Signature'], ['return', 'Return'], ['business', 'Business']];

  function parse(text, now) {
    now = now || new Date();
    const lines = text.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const t = { trip: null, date: null, pickup: null, store: null, address: null, shop: null, shopping: false,
      base: null, tips: null, total: null, listed: [], stops: [], status: null };
    let zone = 'top', stop = null, m; t.tipLine = false;
    lines.forEach((ln, i) => {
      const low = ln.toLowerCase();
      if (!t.trip && (m = ln.match(/Trip\s*[#4&]?\s*[#]?\s*([\dOo]{3,6})\b/i))) t.trip = m[1].replace(/o/gi, '0').slice(-4);
      if (/pick(ed)?\s*-?\s*up\b/i.test(ln) && (m = ln.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(\d{1,2})\b/i))) {
        zone = 'pickup';
        const mo = MONTHS[m[1].toLowerCase()], day = +m[2];
        let y = now.getFullYear();
        if (new Date(y, mo, day) > new Date(now.getTime() + 864e5)) y--;
        t.date = y + '-' + pad(mo + 1) + '-' + pad(day);
        t.pickup = clock(ln);
        return;
      }
      if (zone === 'top') {
        if (/^\W*tips\b/i.test(ln)) t.tipLine = true;
        const v = money(ln);
        if (v !== null) {
          if (/total/i.test(ln)) t.total = v;
          else if (/\bbase\b/i.test(ln)) t.base = v;
          else if (/\btips?\b/i.test(ln)) t.tips = v;
          else {
            const label = ln.replace(/[-]?\s*[$S§]\s*\d.*$/, '').replace(/[^A-Za-z /&-]/g, '').trim();
            if (label.length > 2) t.listed.push({ label, amount: v });
          }
        }
        return;
      }
      if (/^\W*shopping\b/i.test(ln)) { t.shopping = true; return; }
      if ((m = low.match(/(\d{1,3})\s*min/)) && !stop) { t.shop = +m[1]; t.shopping = true; return; }
      if (/^\W*[\dil|]{1,2}\s*(st|nd|rd|th)\s+stop/i.test(ln)) { stop = { time: null, tags: [], order: null, status: null }; t.stops.push(stop); return; }
      if (stop) {
        const c = clock(ln); if (c !== null && stop.time === null) stop.time = c;
        TAGS.forEach(([k, name]) => { if (low.includes(k) && !stop.tags.includes(name)) stop.tags.push(name); });
        if ((m = ln.replace(/(\d)\s(?=\d)/g, '$1').match(/(\d{12,18})/))) stop.order = m[1];
        if ((m = low.match(/\b(delivered|returned|cancell?ed|undeliverable)\b/))) stop.status = m[1][0].toUpperCase() + m[1].slice(1);
        return;
      }
      if (!t.store && (m = ln.match(/(walmart|sam'?.?s\s*club)(.*)/i))) {
        const brand = /walmart/i.test(m[1]) ? 'Walmart' : "Sam's Club";
        const num = (m[2].match(/[#]\s*(\d{1,5})/) || m[2].match(/(\d{2,5})\W*$/) || [])[1] || '';
        t.store = (brand + (num ? ' #' + num : '')).trim();
        return;
      }
      if (t.store && !t.address && (m = ln.match(/^(\d+\s.+?),\s*(.+?),\s*([A-Z]{2})\b/))) t.address = m[1] + ', ' + m[2] + ', ' + m[3];
    });
    const tipMissed = t.tips === null && t.tipLine;
    if (t.tips === null && t.base !== null) t.tips = 0;
    // a delivery can't come before its pickup: put back a clipped leading 1, or roll past midnight
    let prev = t.pickup;
    t.stops.forEach(s => {
      if (s.time === null || prev === null) return;
      if (s.time < prev) {
        const h12 = Math.floor(s.time / 60) % 12;
        if (h12 >= 0 && h12 <= 2 && s.time + 600 >= prev && s.time + 600 - prev < 240) s.time += 600;
        else if (s.time + 1440 - prev < 300) s.time += 1440;
        else s.bad = true;
      }
      if (!s.bad) prev = s.time;
    });
    const listed = t.listed.reduce((a, x) => a + x.amount, 0);
    t.incentive = t.total !== null && t.base !== null ? t.total - t.base - t.tips : listed;
    t.problems = [];
    if (t.base === null) t.problems.push('base pay');
    if (tipMissed) t.problems.push('tip');
    if (t.total === null) t.problems.push('total');
    if (!t.date) t.problems.push('date');
    if (t.pickup === null) t.problems.push('pickup time');
    if (!t.stops.length || t.stops.some(s => s.time === null || s.bad)) t.problems.push('delivery time');
    if (t.incentive < 0) t.problems.push('total');
    t.found = (t.base !== null || t.total !== null) && (t.date !== null || t.trip !== null);
    return t;
  }

  /* ---------- text -> incentives (the "Earn $200, extra after 20 qualifying trips" screen) ---------- */
  function parseIncentives(text, now) {
    now = now || new Date();
    const lines = text.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!/incentive/i.test(text) || !/\bearn\b/i.test(text) || /Trip\s*#/i.test(text)) return null;
    const near = (mon, day) => { // the year that puts the date closest to today
      const mo = MONTHS[mon.slice(0, 3).toLowerCase()];
      const y = [-1, 0, 1].map(k => now.getFullYear() + k).sort((a, b) => Math.abs(new Date(a, mo, day) - now) - Math.abs(new Date(b, mo, day) - now))[0];
      return y + '-' + pad(mo + 1) + '-' + pad(day);
    };
    const MO = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[.,]?\\s*(\\d{1,2})';
    const span = new RegExp(MO + '(?:\\s*\\S{1,3}\\s*' + MO + ')?', 'i');
    const out = []; let range = null, x = null, m;
    lines.forEach(ln => {
      if ((m = ln.match(span))) { range = { start: near(m[1], +m[2]) }; range.end = m[3] ? near(m[3], +m[4]) : range.start; x = null; return; }
      if (/\bearn\b/i.test(ln) && (m = ln.replace(/[Oo](?=[\dOo.,]|\s*$)/g, '0').match(/[$S§]\s*(\d[\d,]*)(\.\d{2})?(?!\d)/))) {
        x = { amount: Math.round(parseFloat(m[1].replace(/,/g, '') + (m[2] || '')) * 100), target: 0, done: null, start: range && range.start, end: range && range.end };
        out.push(x); return;
      }
      if (!x) return;
      if ((m = ln.match(/after\s+(\d{1,3})\b.*trip/i))) x.target = +m[1];
      else if ((m = ln.replace(/\b[Oo](?=\s*\/)/g, '0').match(/(\d{1,3})\s*\/\s*(\d{1,3})\s*trip/i))) { x.done = +m[1]; x.outOf = +m[2]; }
    });
    // per-trip extras are already inside each trip's total, so only "after N trips" ones are kept
    return out.filter(i => i.target || i.outOf).map(i => {
      const ok = i.start && i.end && i.end >= i.start && i.amount > 0 && i.target && (!i.outOf || i.outOf === i.target);
      return { amount: i.amount, target: i.target || i.outOf, done: i.outOf === i.target ? i.done : null, start: i.start, end: i.end, sure: !!ok };
    });
  }
  function agreeInc(a, b) {
    if (!a || !b) return (a || b || []).map(i => Object.assign(i, { sure: false }));
    if (a.length !== b.length) return (a.length > b.length ? a : b).map(i => Object.assign(i, { sure: false }));
    return a.map((i, k) => {
      const j = b[k];
      if (i.done === null) i.done = j.done; else if (j.done !== null && j.done !== i.done) i.done = null;
      i.sure = i.sure && j.sure && ['amount', 'target', 'start', 'end'].every(p => i[p] === j[p]);
      return i;
    });
  }

  /* ---------- engine ---------- */
  let worker = null;
  async function engine() {
    if (worker) return worker;
    const here = new URL('./', location.href).href;
    worker = await Tesseract.createWorker('eng', 1, {
      workerPath: here + 'worker.min.js', workerBlobURL: false,
      corePath: here + 'tesseract-core-simd-lstm.wasm.js', langPath: here.replace(/\/$/, ''), gzip: true
    });
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '0' });
    return worker;
  }
  /* Two reads at different sizes. Where they differ, keep the sound one; if both look sound, flag it. */
  function agree(a, b) {
    if (!b || !b.found) return a;
    if (!a.found) return b;
    const pa = new Set(a.problems), pb = new Set(b.problems);
    const r = pb.size < pa.size ? b : a, o = r === a ? b : a, bad = new Set(r.problems);
    const pick = (key, name) => {
      if (r[key] === o[key]) return;
      if (r[key] === null || (r.problems.includes(name) && !o.problems.includes(name))) { r[key] = o[key]; bad.delete(name); }
      else if (o[key] !== null && !o.problems.includes(name)) bad.add(name);
    };
    pick('base', 'base pay'); pick('total', 'total'); pick('tips', 'tip'); pick('date', 'date'); pick('pickup', 'pickup time');
    if (o.shop > r.shop) r.shop = o.shop; // a clipped digit only ever makes it shorter
    ['trip', 'store', 'address', 'shop'].forEach(k => { if (r[k] === null) r[k] = o[k]; });
    if (o.stops.length > r.stops.length) r.stops = o.stops;
    r.stops.forEach((s, i) => {
      const q = o.stops[i]; if (!q) return;
      if (s.time === null || s.bad) { s.time = q.time; s.bad = q.bad; }
      else if (q.time !== null && !q.bad && q.time !== s.time) bad.add('delivery time');
      q.tags.forEach(x => { if (!s.tags.includes(x)) s.tags.push(x); });
      s.order = s.order || q.order; s.status = s.status || q.status;
    });
    if (r.stops.length && r.stops.every(s => s.time !== null && !s.bad) && a.problems.concat(b.problems).includes('delivery time') && !(pa.has('delivery time') && pb.has('delivery time'))) bad.delete('delivery time');
    if (r.total !== null && r.base !== null) r.incentive = r.total - r.base - (r.tips || 0);
    if (r.incentive < 0) bad.add('total');
    r.problems = [...bad];
    return r;
  }
  async function read(file, now) {
    const bmp = await loadBitmap(file), w = await engine(), out = [], inc = [];
    for (const size of SIZES) {
      const pic = clean(bmp, size);
      const { data } = await w.recognize(pic);
      pic.width = 0; out.push(parse(data.text, now)); inc.push(parseIncentives(data.text, now));
    }
    if (bmp.close) bmp.close();
    if (inc.some(Boolean)) return { incentives: agreeInc(inc[0], inc[1]) };
    return agree(out[0], out[1]);
  }
  async function stop() { if (worker) { const w = worker; worker = null; await w.terminate(); } }
  window.Reader = { read, parseIncentives, parse, agree, stop, engine };
})();
