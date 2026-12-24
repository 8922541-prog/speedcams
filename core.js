// Геометрия и логика предупреждений. Без DOM, чтобы можно было тестировать в node.
(function (root) {
  const R = Math.PI / 180, M = 111320;
  const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  function dist(a, b) {
    const k = Math.cos(((a.lat + b.lat) / 2) * R);
    return Math.hypot((a.lon - b.lon) * k, a.lat - b.lat) * M;
  }
  function bearing(a, b) {
    const k = Math.cos(a.lat * R);
    return (Math.atan2((b.lon - a.lon) * k, b.lat - a.lat) / R + 360) % 360;
  }
  function buildRoute(coords) { // [[lon,lat],...]
    const pts = coords.map(c => ({ lon: c[0], lat: c[1] })), cum = [0], brg = [];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
      brg.push(bearing(pts[i - 1], pts[i]));
    }
    return { pts, cum, brg, length: cum[cum.length - 1] };
  }
  function onSegment(rt, i, p) {
    const a = rt.pts[i], b = rt.pts[i + 1], k = Math.cos(p.lat * R) * M;
    const bx = (b.lon - a.lon) * k, by = (b.lat - a.lat) * M;
    const px = (p.lon - a.lon) * k, py = (p.lat - a.lat) * M;
    const l2 = bx * bx + by * by;
    const t = l2 ? Math.max(0, Math.min(1, (px * bx + py * by) / l2)) : 0;
    return { d: Math.hypot(px - t * bx, py - t * by), along: rt.cum[i] + t * (rt.cum[i + 1] - rt.cum[i]) };
  }
  // hint: прошлая позиция на маршруте. Нужна, когда маршрут проходит одно место дважды.
  function project(rt, p, hint) {
    let best = null, near = null;
    for (let i = 0; i < rt.pts.length - 1; i++) {
      const s = onSegment(rt, i, p); s.bearing = rt.brg[i];
      if (!best || s.d < best.d) best = s;
      if (hint != null && s.along > hint - 200 && s.along < hint + 1500 && (!near || s.d < near.d)) near = s;
    }
    return near && near.d < 60 ? near : best;
  }
  function headingMatches(cam, h) {
    if (cam.dir != null) return angDiff(cam.dir, h) <= 60;
    if (cam.axis != null) return Math.min(angDiff(cam.axis, h), angDiff(cam.axis + 180, h)) <= 60;
    return true;
  }
  function camerasOnRoute(rt, cams) {
    const out = [];
    for (const cam of cams) {
      const lim = cam.axis != null ? 45 : 30;
      let best = null;
      const flush = () => { if (best) out.push({ cam, along: best.along }); best = null; };
      for (let i = 0; i < rt.pts.length - 1; i++) {
        const a = rt.pts[i], seg = rt.cum[i + 1] - rt.cum[i];
        if (Math.abs(a.lat - cam.lat) * M > seg + 200) { flush(); continue; }
        const s = onSegment(rt, i, cam);
        if (s.d <= lim && headingMatches(cam, rt.brg[i])) { if (!best || s.d < best.d) best = s; }
        else if (best && s.d > 150) flush();
      }
      flush();
    }
    return out.sort((x, y) => x.along - y.along);
  }
  // Камеры впереди по курсу. Чем ближе камера, тем шире сектор: на повороте она бывает сбоку.
  function camerasAhead(cams, p, heading, max = 1200) {
    const out = [];
    if (heading == null) return out;
    for (const cam of cams) {
      if (Math.abs(cam.lat - p.lat) * M > max) continue;
      const d = dist(p, cam);
      if (d > max || !headingMatches(cam, heading)) continue;
      if (angDiff(bearing(p, cam), heading) > (d < 25 ? 90 : d < 150 ? 75 : d < 400 ? 50 : 30)) continue;
      out.push({ cam, dist: d });
    }
    return out.sort((a, b) => a.dist - b.dist);
  }
  const thresholds = kmh => kmh > 65 ? { far: 1000, near: 300, last: 100 } : { far: 500, near: 150, last: 60 };
  // Решает, о какой камере и когда предупреждать. Источника два: маршрут и камеры впереди по курсу.
  // Второй страхует первый, если камера почему-то не попала на линию маршрута.
  function makeGuard() {
    const seen = new Map(); // id -> { lvl, min }
    return {
      // route: { cams: [{cam, along}] } или null; along: позиция на маршруте или null
      update({ cams, p, heading, kmh, route, along }) {
        const list = [], ids = new Set(), moving = kmh > 7;
        // На маршруте курс берём с дороги: он точнее, чем курс по скачущим точкам GPS.
        if (route && route.rt && along != null) heading = pointAt(route.rt, along).heading;
        for (const [id, s] of seen) { // проехали и удалились: следующий проезд предупреждаем заново
          const d = dist(p, s.cam); s.min = Math.min(s.min, d);
          if (s.min < 60 && d > s.min + 20 && heading != null && angDiff(bearing(p, s.cam), heading) > 90) s.passed = true;
          else if (s.passed && d > 30 && heading != null && angDiff(bearing(p, s.cam), heading) < 45) s.passed = false; // снова едем к ней
          if (d > 1500 || (d > s.min + 150 && heading != null && angDiff(bearing(p, s.cam), heading) > 90)) seen.delete(id);
        }
        if (route && along != null) for (const c of route.cams) {
          const d = c.along - along;
          const s = seen.get(c.cam.id); // проехали, если так говорят два измерения подряд: один скачок GPS не в счёт
          if (s && d > -100 && d < 1500) { s.neg = d <= 0 ? (s.neg || 0) + 1 : 0; if (s.neg >= 2) s.passed = true; }
          if (d > -15 && !ids.has(c.cam.id)) { ids.add(c.cam.id); list.push({ cam: c.cam, dist: Math.max(0, d) }); }
        }
        if (moving) for (const c of camerasAhead(cams, p, heading)) if (!ids.has(c.cam.id)) list.push(c);
        list.sort((a, b) => a.dist - b.dist);
        const next = list[0] || null, t = thresholds(kmh);
        // close: до камеры последние метры и она ещё не позади. Пока он есть, сайт пищит.
        // Если камер рядом несколько, берём дальнюю: замолчать можно только после последней.
        const close = moving && list.filter(c => c.dist > 0 && c.dist <= t.last && !seen.get(c.cam.id)?.passed).pop() || null;
        if (moving) for (const c of list) {
          if (c.dist > t.far) break;
          const lvl = c.dist <= t.last ? 3 : c.dist <= t.near ? 2 : 1, s = seen.get(c.cam.id), was = s ? s.lvl : 0;
          if (lvl <= was || (lvl === 1 && c !== next)) continue;
          seen.set(c.cam.id, { cam: c.cam, lvl, min: s ? s.min : Infinity, passed: !!s?.passed, neg: s?.neg || 0 });
          // Первое предупреждение всегда голосом, даже если камера появилась совсем близко.
          return { next: c, close, fired: lvl === 3 ? (was >= 2 ? "last" : "near") : lvl === 2 ? "near" : "far" };
        }
        return { next, close, fired: null };
      }
    };
  }
  // Какие записи проиграть. null = такой записи нет, фразу скажет голос телефона.
  function alertClips(m, limit, over) {
    const near = (x, d) => Math.abs(m - x) <= d;
    const out = [m >= 900 ? "d1000" : near(500, 75) ? "d500" : near(300, 50) ? "d300" : near(150, 30) ? "d150" : "ahead"];
    if (limit) { if (![40, 50, 70, 90].includes(limit)) return null; out.push("l" + limit); }
    if (over) out.push("slow");
    return out;
  }
  // Высота солнца над горизонтом в градусах (точности в пару минут хватает для ночной темы).
  function sunAltitude(ms, lat, lon) {
    const n = ms / 86400000 + 2440587.5 - 2451545;
    const g = (357.529 + .98560028 * n) * R, q = 280.459 + .98564736 * n;
    const L = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * R, e = 23.439 * R;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const h = ((18.697374558 + 24.06570982441908 * n) * 15 + lon) * R - ra;
    return Math.asin(Math.sin(lat * R) * Math.sin(dec) + Math.cos(lat * R) * Math.cos(dec) * Math.cos(h)) / R;
  }
  function pointAt(rt, m) {
    m = Math.max(0, Math.min(rt.length, m));
    let lo = 0, hi = rt.cum.length - 1;
    while (hi - lo > 1) { const x = (lo + hi) >> 1; if (rt.cum[x] <= m) lo = x; else hi = x; }
    const s = rt.cum[hi] - rt.cum[lo], t = s ? (m - rt.cum[lo]) / s : 0, a = rt.pts[lo], b = rt.pts[hi];
    return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t, heading: rt.brg[lo] };
  }
  const api = { angDiff, dist, bearing, buildRoute, project, headingMatches, camerasOnRoute, camerasAhead, makeGuard, alertClips, sunAltitude, pointAt };
  if (typeof module !== "undefined") module.exports = api; else root.Core = api;
})(this);
