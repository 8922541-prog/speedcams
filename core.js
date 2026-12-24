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
  // Без маршрута: ближайшая камера впереди по курсу.
  function cameraAhead(cams, p, heading, max = 1200) {
    let best = null;
    if (heading == null) return null;
    for (const cam of cams) {
      const d = dist(p, cam);
      if (d > max || !headingMatches(cam, heading)) continue;
      if (angDiff(bearing(p, cam), heading) > (d < 150 ? 60 : 30)) continue;
      if (!best || d < best.dist) best = { cam, dist: d };
    }
    return best;
  }
  const thresholds = kmh => kmh > 65 ? { far: 1000, near: 300 } : { far: 500, near: 150 };
  // Возвращает "far", "near" или null; каждый уровень срабатывает один раз на проезд.
  function makeAlerter() {
    const seen = new Map();
    return {
      check(key, d, kmh) {
        const t = thresholds(kmh), lvl = d <= t.near ? 2 : d <= t.far ? 1 : 0;
        if (lvl <= (seen.get(key) || 0)) return null;
        seen.set(key, lvl);
        return lvl === 2 ? "near" : "far";
      },
      forget(keep) { for (const k of seen.keys()) if (!keep(k)) seen.delete(k); },
      reset() { seen.clear(); }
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
  function pointAt(rt, m) {
    m = Math.max(0, Math.min(rt.length, m));
    let lo = 0, hi = rt.cum.length - 1;
    while (hi - lo > 1) { const x = (lo + hi) >> 1; if (rt.cum[x] <= m) lo = x; else hi = x; }
    const s = rt.cum[hi] - rt.cum[lo], t = s ? (m - rt.cum[lo]) / s : 0, a = rt.pts[lo], b = rt.pts[hi];
    return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t, heading: rt.brg[lo] };
  }
  const api = { angDiff, dist, bearing, buildRoute, project, headingMatches, camerasOnRoute, cameraAhead, makeAlerter, alertClips, pointAt };
  if (typeof module !== "undefined") module.exports = api; else root.Core = api;
})(this);
