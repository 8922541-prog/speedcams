// Запуск: tests/run.sh
function runTests(C, data, osrm) {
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
  ok("впереди по курсу", C.cameraAhead([cam()], { lat: 59, lon: 25.04 }, 90).dist > 500);
  ok("позади не видна", C.cameraAhead([cam()], { lat: 59, lon: 25.06 }, 90) === null);
  const al = C.makeAlerter(), f = [];
  for (let d = 1500; d >= 0; d -= 25) { const a = al.check("k", d, 90); if (a) f.push(a + d); }
  ok("ровно два предупреждения", f.join() === "far1000,near300", f.join());
  const jump = C.makeAlerter(); ok("сразу вблизи: только near", jump.check("k", 100, 90) === "near" && jump.check("k", 50, 90) === null);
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
    // проезд всего маршрута: каждая камера должна дать одно far и одно near
    const a = C.makeAlerter(), got = {}; let hint = null;
    for (let m = 0; m < rt.length; m += 25) {
      hint = C.project(rt, C.pointAt(rt, m), hint).along;
      const n = cs.find(c => c.along > hint - 15); if (!n) break;
      const k = n.cam.id + "@" + n.along, x = a.check(k, n.along - hint, 90); if (x) (got[k] = got[k] || []).push(x);
    }
    ok(name + ": предупреждения по каждой камере", cs.every(c => (got[c.cam.id + "@" + c.along] || []).includes("near")), Object.keys(got).length + "/" + cs.length);
    const near = all.filter(c => !cs.some(x => x.cam === c) && C.project(rt, c).d < 45);
    out.push("     рядом, но встречные/поперечные: " + near.map(c => c.name + " " + c.km).join("; "));
  }
  out.push(bad ? "ПРОВАЛЕНО: " + bad : "ВСЁ ПРОШЛО"); return out.join("\n");
}
