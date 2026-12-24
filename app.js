"use strict";
const $ = id => document.getElementById(id);
const OSRM = "https://router.project-osrm.org/route/v1/driving/";
const PHOTON = "https://photon.komoot.io/api/";
const EE_BOX = "21.5,57.5,28.3,59.9";

let cams = [], routes = [], active = 0, dest = null, origin = null;
let drive = null; // {route, watch, timer, hint, last, off, ...}
let muted = false, lastFix = null;

const map = new maplibregl.Map({
  container: "map", style: "https://tiles.openfreemap.org/styles/liberty",
  center: [25.2, 58.75], zoom: 6.7, attributionControl: { compact: true,
    customAttribution: 'Камеры: <a href="https://tarktee.ee">Tark Tee</a>, OpenStreetMap' }
});
map.addControl(new maplibregl.NavigationControl(), "top-right");
const me = new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "me" }) });
const mapReady = new Promise(r => map.on("load", r));

const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a
  : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c;
const camWord = n => `${n} ${plural(n, "камера", "камеры", "камер")}`;
const km = m => m < 1000 ? `${Math.max(0, Math.round(m / 10) * 10)} м` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace(".", ",")} км`;
const mins = s => { const m = Math.round(s / 60); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const say = t => { $("msg").textContent = t || ""; $("msg").hidden = !t; };
const usable = () => cams.filter(c => c.official || $("showOld").checked);

// ---------- камеры на карте ----------
const camGeo = list => ({ type: "FeatureCollection", features: list.map(c => ({ type: "Feature",
  geometry: { type: "Point", coordinates: [c.lon, c.lat] },
  properties: { id: c.id, limit: c.limit ? String(c.limit) : "?", official: c.official } })) });

const camsReady = fetch("cameras.json").then(r => { if (!r.ok) throw 0; return r.json(); }).then(async d => {
  cams = d.cameras;
  $("upd").textContent = `Данные от ${d.updated.split("-").reverse().join(".")}`;
  await mapReady;
  map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#0b5fa5", "line-width": 6, "line-opacity": .8 } });
  map.addSource("cams", { type: "geojson", data: camGeo(usable()) });
  map.addLayer({ id: "cams", type: "circle", source: "cams", paint: {
    "circle-color": "#fff", "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 5, 10, 11],
    "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 10, 4],
    "circle-stroke-color": ["case", ["get", "official"], "#d9252a", "#8a949d"] } });
  map.addLayer({ id: "camText", type: "symbol", source: "cams", minzoom: 8.5, layout: {
    "text-field": ["get", "limit"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-allow-overlap": true } });
  map.on("click", "cams", e => {
    const c = cams.find(x => x.id === e.features[0].properties.id), box = document.createElement("div");
    const add = t => { const p = document.createElement("div"); p.textContent = t; box.append(p); return p; };
    add(c.name || "Камера").style.fontWeight = "700";
    if (c.road) add(c.road + (c.km != null ? `, ${c.km.toFixed(1)} км` : ""));
    add(c.limit ? `Ограничение ${c.limit} км/ч` : "Ограничение неизвестно");
    if (c.both) add("Меряет в обе стороны");
    if (!c.official) add("Нет в официальном списке, возможно, снята");
    new maplibregl.Popup().setLngLat([c.lon, c.lat]).setDOMContent(box).addTo(map);
  });
  map.on("mouseenter", "cams", () => map.getCanvas().style.cursor = "pointer");
  map.on("mouseleave", "cams", () => map.getCanvas().style.cursor = "");
});
camsReady.catch(() => say("Не удалось загрузить список камер. Обновите страницу."));
$("showOld").onchange = () => { map.getSource("cams")?.setData(camGeo(usable())); if (routes.length) { rescan(); showRoute(); } };

// ---------- поиск адреса ----------
let sugTimer, sugSeq = 0;
function placeLabel(p) {
  const main = p.name || [p.street, p.housenumber].filter(Boolean).join(" ");
  return [main, [p.name && p.street ? `${p.street} ${p.housenumber || ""}`.trim() : "", p.city, p.county].filter(x => x && x !== main).join(", ")];
}
async function geocode(q, limit) {
  const r = await fetch(`${PHOTON}?q=${encodeURIComponent(q)}&limit=${limit}&bbox=${EE_BOX}`);
  if (!r.ok) throw new Error("geocode");
  return (await r.json()).features.filter(f => f.properties.countrycode === "EE").map(f => {
    const [name, sub] = placeLabel(f.properties);
    return { name, sub, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
}
for (const id of ["from", "to"]) $(id).addEventListener("input", () => {
  if (id === "from") origin = null; else dest = null;
  clearTimeout(sugTimer); const q = $(id).value.trim(), seq = ++sugSeq;
  if (q.length < 3) return void ($("suggest").hidden = true);
  sugTimer = setTimeout(async () => {
    try {
      const found = await geocode(q, 5); if (seq !== sugSeq) return;
      $("suggest").replaceChildren(...found.map(p => {
        const li = document.createElement("li"), b = document.createElement("button"), s = document.createElement("small");
        b.type = "button"; b.textContent = p.name; s.textContent = p.sub; b.append(s);
        b.onclick = () => { $(id).value = p.name; if (id === "from") origin = p; else dest = p; $("suggest").hidden = true; };
        li.append(b); return li;
      }));
      $("suggest").hidden = !found.length;
    } catch { /* подсказки не обязательны, поиск повторится при построении */ }
  }, 350);
});

// ---------- геолокация ----------
const geoError = e => e.code === 1
  ? "Геолокация запрещена. " + (/iPhone|iPad/.test(navigator.userAgent)
    ? "Откройте Настройки → Конфиденциальность и безопасность → Службы геолокации → ваш браузер → «При использовании». Затем обновите страницу."
    : /Android/.test(navigator.userAgent)
    ? "Нажмите значок слева от адреса сайта → Разрешения → Местоположение → Разрешить. Проверьте, что геолокация включена и на телефоне."
    : "Нажмите значок слева от адреса сайта и разрешите местоположение.")
  : "Не удалось определить местоположение. Проверьте, что GPS включён.";
const locate = () => new Promise((ok, no) => {
  if (!navigator.geolocation || !isSecureContext) return no(new Error("Геолокация работает только через HTTPS или localhost."));
  navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude }),
    e => no(new Error(geoError(e))), { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
});

// Спрашиваем разрешение сразу при открытии сайта и показываем человека на карте.
// Кнопка остаётся, пока нет координат: часть браузеров показывает запрос только после нажатия.
async function askLocation() {
  try {
    const p = await locate();
    $("geo").hidden = true; say("");
    if (drive) return;
    me.setLngLat([p.lon, p.lat]).addTo(map);
    if (!routes.length) map.easeTo({ center: [p.lon, p.lat], zoom: 11 });
  } catch (e) { if (!drive && !routes.length) say(e.message); }
}
$("geo").onclick = () => { say(""); askLocation(); };
askLocation();

// ---------- маршрут ----------
async function fetchRoutes(a, b, alternatives) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`${OSRM}${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&alternatives=${alternatives}`, { signal: ctl.signal });
    const d = await r.json();
    if (d.code !== "Ok") throw 0;
    return d.routes.map(x => ({ rt: Core.buildRoute(x.geometry.coordinates), geometry: x.geometry, dur: x.duration, len: x.distance }));
  } catch { throw new Error("Не удалось построить маршрут. Попробуйте ещё раз."); }
  finally { clearTimeout(t); }
}
const rescan = () => routes.forEach(r => r.cams = Core.camerasOnRoute(r.rt, usable()));
const drawRoute = r => map.getSource("route").setData(r ? { type: "Feature", properties: {}, geometry: r.geometry } : { type: "FeatureCollection", features: [] });

$("search").onsubmit = async e => {
  e.preventDefault(); say(""); $("suggest").hidden = true; sugSeq++; clearTimeout(sugTimer);
  const q = $("to").value.trim(), f = $("from").value.trim();
  if (!q) return say("Укажите, куда едете.");
  $("build").disabled = true;
  try {
    await camsReady;
    const find = async t => { const r = await geocode(t, 1).catch(() => { throw new Error("Поиск адресов недоступен. Попробуйте ещё раз."); });
      if (!r.length) throw new Error(`Не нашли «${t}» в Эстонии.`); return r[0]; };
    dest = dest || await find(q);
    const start = f ? (origin = origin || await find(f)) : await locate();
    if (!f) $("geo").hidden = true;
    routes = await fetchRoutes(start, dest, "true"); active = 0; rescan(); showRoute(true);
  } catch (err) { say(err.message); }
  finally { $("build").disabled = false; }
};
function showRoute(fit) {
  const r = routes[active], n = r.cams.length;
  drawRoute(r); document.body.classList.add("routed"); $("route").hidden = false;
  $("sum").textContent = n ? `По пути ${camWord(n)}` : "По пути камер нет";
  $("meta").textContent = `${km(r.len)}, ${mins(r.dur)}`;
  $("alts").replaceChildren(...(routes.length > 1 ? routes.map((x, i) => {
    const b = document.createElement("button"); b.textContent = `${mins(x.dur)}, ${camWord(x.cams.length)}`;
    b.setAttribute("aria-pressed", i === active); b.onclick = () => { active = i; showRoute(true); }; return b;
  }) : []));
  $("cams").replaceChildren(...r.cams.map(({ cam, along }) => {
    const li = document.createElement("li"), s = document.createElement("span"), d = document.createElement("div"), sm = document.createElement("small");
    s.className = "sign"; s.textContent = cam.limit || "?"; d.textContent = cam.name || "Камера";
    sm.textContent = (cam.road || "Неподтверждённая") + (cam.official && cam.dir == null && !cam.both ? ", направление неизвестно" : "");
    d.append(sm); li.append(s, d, km(along)); return li;
  }));
  if (fit) {
    const b = new maplibregl.LngLatBounds(); r.geometry.coordinates.forEach(c => b.extend(c));
    const wide = innerWidth > 700;
    map.fitBounds(b, { padding: wide ? { left: 400, right: 60, top: 60, bottom: 60 } : { left: 30, right: 30, top: 40, bottom: innerHeight * .47 } });
  }
}
$("clear").onclick = () => { routes = []; drawRoute(null); $("route").hidden = true; document.body.classList.remove("routed"); };

// ---------- звук ----------
let audio;
function unlockAudio() { // iOS разрешает звук только после нажатия
  audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume();
}
function beep(times) {
  if (muted || !audio) return;
  for (let i = 0; i < times; i++) {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * .22;
    o.frequency.value = 880; g.gain.setValueAtTime(.35, t); g.gain.exponentialRampToValueAtTime(.001, t + .18);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .2);
  }
}
// Записанный голос: файлы в voice/. Если чего-то нет, говорит голос телефона.
const CLIPS = ["go", "d1000", "d500", "d300", "d150", "ahead", "l40", "l50", "l70", "l90", "slow", "reroute", "arrived"];
const clipData = {}, clipBuf = {};
let playing = [], live = true;
try { live = localStorage.getItem("voice") !== "phone"; } catch { /* хранилище недоступно */ }
const clipsLoaded = Promise.all(CLIPS.map(async n => {
  try { const r = await fetch(`voice/${n}.m4a?v=5`); if (r.ok) clipData[n] = await r.arrayBuffer(); } catch { /* скажет телефон */ }
}));
async function decodeClips() {
  await clipsLoaded;
  await Promise.all(CLIPS.map(async n => {
    if (clipBuf[n] || !clipData[n]) return;
    try { clipBuf[n] = await audio.decodeAudioData(clipData[n].slice(0)); } catch { /* скажет телефон */ }
  }));
}
function hush() {
  playing.forEach(s => { try { s.stop(); } catch { /* уже закончилась */ } }); playing = [];
  window.speechSynthesis?.cancel();
}
function speak(text, clips, delay = 0) {
  if (muted) return;
  hush();
  if (live && clips && audio?.state === "running" && clips.every(n => clipBuf[n])) {
    let t = audio.currentTime + .05 + delay;
    for (const n of clips) {
      const s = audio.createBufferSource(); s.buffer = clipBuf[n]; s.connect(audio.destination); s.start(t);
      playing.push(s); t += clipBuf[n].duration + .06;
    }
    return;
  }
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = "ru-RU"; speechSynthesis.speak(u);
}
$("mute").onclick = () => { muted = !muted; if (muted) hush(); $("mute").textContent = muted ? "Звук выкл." : "Звук вкл."; };

const voiceLabel = () => $("voice").textContent = live ? "Голос: живой. Сменить на голос телефона" : "Голос: телефона. Сменить на живой";
voiceLabel();
$("voice").onclick = async () => {
  live = !live; voiceLabel(); unlockAudio();
  try { localStorage.setItem("voice", live ? "live" : "phone"); } catch { /* не запомнится */ }
  if (live) { await audio.resume(); await decodeClips(); }
  speak("Через 300 метров камера. Ограничение 90.", ["d300", "l90"]);
};

// ---------- поездка ----------
let wake;
const keepAwake = async () => { try { wake = await navigator.wakeLock?.request("screen"); if (!drive) wake?.release(); } catch { /* не поддерживается */ } };
document.addEventListener("visibilitychange", () => { if (drive && !document.hidden) keepAwake(); });

function start(route, demo) {
  stop(); unlockAudio(); keepAwake(); lastFix = null;
  drive = { route, demo, hint: null, off: 0, passed: 0, alerter: Core.makeAlerter() };
  document.body.classList.add("driving"); $("hud").hidden = false;
  hud(null, "Ищем спутники…", ""); $("speed").firstChild.textContent = "–"; $("left").textContent = "";
  const d0 = drive; Promise.race([Promise.all([audio.resume(), decodeClips()]), new Promise(r => setTimeout(r, 2000))]).then(() => { if (drive === d0 && !d0.spoke) speak(route ? (route.cams.length ? `Поехали. По пути ${camWord(route.cams.length)}` : "Поехали. По пути камер нет") : "Слежу за камерами", ["go"]); });
  if (demo) {
    let m = Math.max(0, (route.cams[0]?.along ?? 0) - 2000); const v = 90 / 3.6, x = 6; // ускоренно в 6 раз
    drive.timer = setInterval(() => {
      m += v * x * .25;
      const p = Core.pointAt(route.rt, m);
      onFix({ ...p, speed: v, accuracy: 5, time: Date.now() });
      if (m >= route.rt.length) stop();
    }, 250);
    return;
  }
  if (!navigator.geolocation || !isSecureContext) { stop(); return say("Геолокация работает только через HTTPS или localhost."); }
  drive.watch = navigator.geolocation.watchPosition(p => onFix({ lat: p.coords.latitude, lon: p.coords.longitude,
    heading: p.coords.heading, speed: p.coords.speed, accuracy: p.coords.accuracy, time: p.timestamp }),
    e => { if (e.code === 1) { stop(); alertMsg(geoError(e)); } else hud(null, "Нет сигнала GPS", "Предупреждения временно не работают"); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function alertMsg(t) { document.body.classList.remove("routed"); say(t); }
function stop() {
  if (!drive) return;
  if (drive.watch != null) navigator.geolocation.clearWatch(drive.watch);
  clearInterval(drive.timer); drive = null; wake?.release(); wake = null; hush();
  me.remove(); $("hud").hidden = true; document.body.classList.remove("driving");
  if (routes.length) { drawRoute(routes[active]); document.body.classList.add("routed"); }
  map.easeTo({ pitch: 0, bearing: 0 });
}
function hud(limit, big, small, level) {
  $("hLimit").textContent = limit ?? ""; $("hDist").textContent = big; $("hName").textContent = small;
  $("hud").className = level || "";
}
function onFix(p) {
  if (!drive) return;
  if (p.accuracy > 150) return hud(null, "Слабый сигнал GPS", "Ждём точное местоположение");
  // Скорость и курс дают не все телефоны: досчитываем по прошлым точкам.
  if (!lastFix) lastFix = p;
  const moved = Core.dist(lastFix, p), dt = (p.time - lastFix.time) / 1000;
  let speed = p.speed, heading = p.heading;
  if (speed == null || isNaN(speed)) speed = dt > 0 ? moved / dt : drive.speed || 0;
  if (heading == null || isNaN(heading)) heading = moved > 12 ? Core.bearing(lastFix, p) : drive.heading ?? null;
  if (moved > 12 || dt > 5) lastFix = p;
  drive.speed = speed; drive.heading = heading;
  const kmh = Math.round(speed * 3.6);

  me.setLngLat([p.lon, p.lat]).addTo(map);
  map.easeTo({ center: [p.lon, p.lat], zoom: 14.5, pitch: 45, bearing: kmh > 7 && heading != null ? heading : map.getBearing(), duration: drive.demo ? 250 : 900, easing: t => t });

  let next = null, along = null; const r = drive.route;
  if (r) {
    const pos = Core.project(r.rt, p, drive.hint);
    if (pos.d <= Math.max(60, p.accuracy)) {
      drive.off = 0; along = drive.hint = pos.along;
      const i = r.cams.findIndex(c => c.along > along - 15);
      $("left").textContent = `${km(r.rt.length - along)}, ${i < 0 ? "камер больше нет" : "ещё " + camWord(r.cams.length - i)}`;
      if (i >= 0) next = { cam: r.cams[i].cam, dist: Math.max(0, r.cams[i].along - along), key: r.cams[i].cam.id + "@" + Math.round(r.cams[i].along) };
      if (r.rt.length - along < 40) { if (!drive.arrived) speak("Вы приехали", ["arrived"]); drive.arrived = true; const d = drive; setTimeout(() => { if (drive === d) stop(); }, 2500); }
    } else if (++drive.off >= 4 && kmh > 7) reroute(p);
  }
  // Без маршрута или в стороне от него смотрим камеры впереди по курсу.
  if (along == null) {
    const a = kmh > 7 ? Core.cameraAhead(usable(), p, heading) : null;
    if (a) next = { ...a, key: a.cam.id };
    drive.alerter.forget(k => k.includes("@") || Core.dist(cams.find(c => c.id === k), p) < 1500);
    $("left").textContent = r ? "Вы сошли с маршрута" : "";
  }
  const lim = next?.cam.limit;
  $("speed").firstChild.textContent = kmh;
  $("speed").className = lim && next.dist < 1000 && kmh > lim ? "over" : "";
  if (!next) return hud(null, along == null ? "Камер рядом нет" : "Камер впереди нет", "");
  const where = [next.cam.name, next.cam.road].filter(Boolean).join(", ");
  const fired = kmh > 7 ? drive.alerter.check(next.key, next.dist, kmh) : null;
  hud(lim || "?", km(next.dist), where, next.dist <= (kmh > 65 ? 300 : 150) ? "near" : next.dist <= 1000 ? "far" : "");
  if (fired) {
    const m = Math.max(50, Math.round(next.dist / 50) * 50), l = lim ? ` Ограничение ${lim}.` : "";
    drive.spoke = true;
    beep(fired === "near" ? 3 : 1); navigator.vibrate?.(fired === "near" ? [200, 100, 200] : 200);
    speak((m >= 1000 ? "Через километр камера." : `Через ${m} метров камера.`) + l + (lim && kmh > lim ? " Сбавьте скорость." : ""),
      Core.alertClips(next.dist, lim, lim && kmh > lim), fired === "near" ? .65 : .25);
  }
}
async function reroute(p) {
  const d = drive;
  if (d.busy || Date.now() - (d.tried || 0) < 15000 || !dest) return;
  d.busy = true; d.tried = Date.now();
  try {
    const [r] = await fetchRoutes(p, dest, "false"); if (drive !== d) return;
    r.cams = Core.camerasOnRoute(r.rt, usable()); routes = [r]; active = 0; showRoute();
    d.route = r; d.hint = null; d.off = 0; speak(`Маршрут перестроен. По пути ${camWord(r.cams.length)}`, ["reroute"]);
  } catch { /* повторим через 15 секунд */ } finally { d.busy = false; }
}
$("go").onclick = () => start(routes[active], false);
$("demo").onclick = () => start(routes[active], true);
$("free").onclick = () => { say(""); camsReady.then(() => start(null, false), () => {}); };
$("stop").onclick = stop;
