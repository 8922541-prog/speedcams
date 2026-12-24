// Запуск: tests/run.sh
function runTests(C, data, osrm, drives) {
  const out = []; let bad = 0;
  const ok = (n, v, info) => { if (!v) bad++; out.push((v ? "ok   " : "FAIL ") + n + (info !== undefined ? "  [" + info + "]" : "")); };
  const cam = (o) => Object.assign({ id: "x", lat: 59, lon: 25.05, axis: 90, dir: 90, limit: 90, official: true }, o);
  const line = C.buildRoute([[25, 59], [25.1, 59]]), back = C.buildRoute([[25.1, 59], [25, 59]]);
  ok("длина ~5.7 км", Math.abs(line.length - 5733) < 20, line.length);
  ok("камера по ходу найдена", C.camerasOnRoute(line, [cam()]).length === 1);
  ok("встречная не считается", C.camerasOnRoute(back, [cam()]).length === 0);
  ok("в обе стороны считается", C.camerasOnRoute(back, [cam({ dir: null })]).length === 1);
  ok("камера в 100 м от дороги не считается", C.camerasOnRoute(line, [cam({ lat: 59.0009 })]).length === 0);
  ok("поперечная дорога не считается", C.camerasOnRoute(line, [cam({ axis: 0, dir: null })]).length === 0);
  const loop = C.buildRoute([[25, 59], [25.1, 59], [25.1, 59.01], [25, 59.01], [25, 59], [25.1, 59]]);
  ok("два проезда = две камеры", C.camerasOnRoute(loop, [cam()]).length === 2);
  const hint = C.camerasOnRoute(loop, [cam()])[1].along;
  ok("позиция на втором круге", Math.abs(C.project(loop, { lat: 59, lon: 25.05 }, hint - 100).along - hint) < 5);
  ok("впереди по курсу", C.camerasAhead([cam()], { lat: 59, lon: 25.04 }, 90)[0].dist > 500);
  ok("позади не видна", C.camerasAhead([cam()], { lat: 59, lon: 25.06 }, 90).length === 0);
  const ride = (rt, cams, route, v, from, to, g = C.makeGuard()) => {
    const f = []; for (let m = from; m < to; m += v) { const p = C.pointAt(rt, m);
      const r = g.update({ cams, p, heading: p.heading, kmh: v * 3.6, route, along: route ? m : null });
      if (r.fired) f.push(r.fired + "@" + r.next.cam.id); } return f.join(); };
  const on = { cams: C.camerasOnRoute(line, [cam()]) };
  ok("три уровня по маршруту", ride(line, [], on, 25, 0, 5000) === "far@x,near@x,last@x", ride(line, [], on, 25, 0, 5000));
  ok("три уровня без маршрута", ride(line, [cam()], null, 25, 0, 5000) === "far@x,near@x,last@x");
  ok("камера выпала из маршрута: страховка", ride(line, [cam()], { cams: [] }, 25, 0, 5000) === "far@x,near@x,last@x");
  ok("старт в 80 м от камеры: сразу голос", ride(line, [cam()], null, 25, on.cams[0].along - 80, 5000) === "near@x");
  const two = [cam(), cam({ id: "y", lon: 25.053 })];
  ok("две камеры рядом: голос про обе", /near@x/.test(ride(line, two, null, 25, 0, 5000)) && /near@y/.test(ride(line, two, null, 25, 0, 5000)), ride(line, two, null, 25, 0, 5000));
  const g2 = C.makeGuard(), both = cam({ dir: null });
  ride(line, [both], null, 25, 0, 5000, g2); ok("обратный проезд предупреждает снова", ride(back, [both], null, 25, 0, 5000, g2) === "far@x,near@x,last@x");
  const sun = iso => C.sunAltitude(Date.parse(iso), 59.437, 24.75);
  ok("солнце: зимний полдень и вечер", sun("2026-12-24T10:20:00Z") > 5 && sun("2026-12-24T10:20:00Z") < 9 && sun("2026-12-24T16:00:00Z") < -5, sun("2026-12-24T10:20:00Z").toFixed(1));
  ok("солнце: закат 24.12 около 15:25", Math.abs(sun("2026-12-24T13:25:00Z") + .8) < 1, sun("2026-12-24T13:25:00Z").toFixed(1));
  ok("солнце: летом в 21:00 ещё день", sun("2026-06-21T18:00:00Z") > 3 && sun("2026-06-21T22:20:00Z") < -5);
  const cl = (...x) => (C.alertClips(...x) || ["нет"]).join("+");
  ok("фраза: километр, лимит", cl(1000, 90, false) === "d1000+l90");
  ok("фраза: 300 м, превышение", cl(300, 70, true) === "d300+l70+slow");
  ok("фраза: 500, 150 и совсем близко", cl(500, 50) + cl(150, 40) + cl(60, null) === "d500+l50d150+l40ahead");
  ok("фраза: 700 м без неверной цифры", cl(700, 90) === "ahead+l90");
  ok("нет записи лимита: голос телефона", cl(300, 80) === "нет");
  const all = data.cameras.filter(c => c.official);
  for (const [name, r] of osrm) {
    const rt = C.buildRoute(r.routes[0].geometry.coordinates), cs = C.camerasOnRoute(rt, all);
    ok(name + ": длина совпадает с OSRM", Math.abs(rt.length - r.routes[0].distance) / rt.length < .01);
    ok(name + ": камеры есть", cs.length > 0, cs.map(c => (c.cam.name) + " " + (c.along / 1000).toFixed(1) + (c.cam.dir == null ? "?" : "")).join("; "));
    const got = {}, g = C.makeGuard(); let hint = null;
    for (let m = 0; m < rt.length; m += 25) {
      const p = C.pointAt(rt, m); hint = C.project(rt, p, hint).along;
      const r = g.update({ cams: all, p, heading: p.heading, kmh: 90, route: { cams: cs }, along: hint });
      if (r.fired) (got[r.next.cam.id] = got[r.next.cam.id] || []).push(r.fired);
    }
    ok(name + ": голос перед каждой камерой", cs.every(c => (got[c.cam.id] || []).includes("near")), cs.length);
    const extra = Object.keys(got).filter(id => !cs.some(c => c.cam.id === id));
    out.push("     сверх маршрута: " + extra.map(id => all.find(c => c.id === id).name).join("; "));
    const near = all.filter(c => !cs.some(x => x.cam === c) && C.project(rt, c).d < 45);
    out.push("     рядом, но встречные/поперечные: " + near.map(c => c.name + " " + c.km).join("; "));
  }
  // Подъезд к каждой камере по реальной дороге: GPS раз в секунду, ошибка до 15 м, с маршрутом и без.
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5;
  const miss = [], late = [], noPing = [], longPing = [], multi = [], singles = new Set(), covered = new Set(); let odd = 0, runs = 0, minLead = 1e9;
  for (const d of drives) {
    const rt = C.buildRoute(d.coords), target = all.find(c => c.id === d.id); if (!target) continue;
    const at = C.project(rt, target).along; covered.add(d.id);
    // Маршрут подходит к камере ближе 60 м больше одного раза (разворот рядом): писк проверяем только на одиночных.
    let passes = 0, inside = false;
    for (let m = 0; m < rt.length; m += 5) { const x = C.dist(C.pointAt(rt, m), target); if (!inside && x < 60) { passes++; inside = true; } else if (x > 90) inside = false; }
    const uturn = d.coords.some((c, i) => i > 1 && C.angDiff(rt.brg[i - 1], rt.brg[i - 2]) > 150 && C.dist(rt.pts[i - 1], target) < 150);
    // Петля у самой камеры: за последние 60 м дорога поворачивает больше чем на 120°. GPS путает её витки.
    const loopy = C.angDiff(C.pointAt(rt, at - 60).heading, C.pointAt(rt, at).heading) > 120;
    const single = passes === 1 && !uturn && !loopy; if (single) singles.add(d.id); else multi.push(d.name + " " + d.h);
    for (const mode of ["маршрут", "свободно"]) for (const kmh of [40, 60, 90, 120]) {
      runs++; const g = C.makeGuard(), v = kmh / 3.6, route = mode === "маршрут" ? { rt, cams: C.camerasOnRoute(rt, all) } : null;
      let last = null, head = null, hint = null, lead = null, ping0 = null, ping1 = 0, wrong = 0, where = 0;
      for (let m = 0; m < Math.min(rt.length, at + 400); m += v) {
        const q = C.pointAt(rt, m), p = { lat: q.lat + rnd() * 30 / 111320, lon: q.lon + rnd() * 30 / 57000 };
        if (!last) last = p; if (C.dist(last, p) > 12) { head = C.bearing(last, p); last = p; }
        let along = null; if (route) { const s = C.project(rt, p, hint); if (s.d <= 60) along = hint = s.along; }
        const r = g.update({ cams: all, p, heading: head, kmh, route, along });
        if (r.close && m < at) ping0 = at - m;
        // камера на самом деле уже позади, а писк ещё идёт
        if (r.close && r.close.cam.id === d.id && C.angDiff(C.bearing(q, target), q.heading) > 100 && C.dist(q, target) > 25) { wrong++; // ближе 25 м не отличить от ошибки GPS
          if (wrong > ping1) { ping1 = wrong; where = Math.round(m - at); } } else wrong = 0;
        if (m < at && r.fired && r.fired !== "last" && r.next.cam.id === d.id && lead == null) lead = at - m;
      }
      const tag = d.name + " " + d.h + "° " + mode + " " + kmh;
      if (!single) { if (ping0 == null || ping1 > 1) odd++; }
      else if (ping0 == null) noPing.push(tag); else if (ping1 > 1) longPing.push(tag + ": " + ping1 + " с, " + where + " м");
      if (lead == null) miss.push(tag); else { minLead = Math.min(minLead, lead / v); if (lead / v < 5) late.push(tag + " " + Math.round(lead) + "м"); }
    }
  }
  ok("проверены все камеры", covered.size === all.length, covered.size + "/" + all.length);
  ok("подъезды: ни одного молчания", !miss.length, runs + " проездов" + (miss.length ? ", молчал: " + miss.length + " " + miss.join("; ") : ""));
  ok("писк перед каждой камерой", !noPing.length, noPing.length ? noPing.length + ": " + noPing.slice(0, 30).join("; ") : "есть везде");
  ok("писк замолкает у камеры", !longPing.length, longPing.length ? longPing.length + ": " + longPing.slice(0, 40).join("; ") : "лишний писк не дольше 1 с");
  out.push("     писк проверен на камерах: " + singles.size + "/" + all.length + "; маршруты с повторным проездом (" + multi.length + ", отличий " + odd + "): " + multi.join("; "));
  ok("предупреждение не позже чем за 5 с", !late.length, late.length ? late.join("; ") : "минимум " + minLead.toFixed(1) + " с");
  out.push(bad ? "ПРОВАЛЕНО: " + bad : "ВСЁ ПРОШЛО"); return out.join("\n");
}
