const $ = (id) => document.getElementById(id);
const PLAN = [
  ["08:30", 200, "Manhã"], ["10:00", 250, "Manhã"], ["11:30", 250, "Manhã"],
  ["13:30", 250, "Tarde"], ["15:00", 250, "Tarde"], ["16:00", 200, "Tarde"], ["17:00", 250, "Tarde"], ["18:00", 250, "Tarde"],
  ["19:30", 200, "Noite"], ["20:30", 200, "Noite"], ["21:30", 200, "Noite"]
];
const TOTAL = PLAN.reduce((a, p) => a + p[1], 0);
const LATE_LIMIT = 60 * 60 * 1000; // avisa na hora; se abrir o app até 1h depois, ainda mostra
const STORE = "hora-da-agua-cronograma";

const LN = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.LocalNotifications : null;
let state = { enabled: true, day: "", taken: {}, alerted: {}, snooze: null, ...safeParse(localStorage.getItem(STORE)) };
let audioContext, wakeLock = null, current = null;

function safeParse(t) { try { return JSON.parse(t) || {}; } catch { return {}; } }
function save() { localStorage.setItem(STORE, JSON.stringify(state)); }
function dayKey(d = new Date()) { return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
function doseDate(i, offset = 0) {
  const [h, m] = PLAN[i][0].split(":").map(Number);
  const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(h, m, 0, 0); return d;
}
function rollover() {
  if (state.day !== dayKey()) { state.day = dayKey(); state.taken = {}; state.alerted = {}; state.snooze = null; save(); }
}
function takenMl() { return PLAN.reduce((a, p, i) => a + (state.taken[i] ? p[1] : 0), 0); }

function nextFuture() {
  const now = Date.now();
  for (let i = 0; i < PLAN.length; i++) if (!state.taken[i] && doseDate(i).getTime() > now) return { i, at: doseDate(i) };
  return { i: 0, at: doseDate(0, 1) };
}
function fmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? h + ":" + p(m) + ":" + p(sec) : p(m) + ":" + p(sec);
}

function renderSchedule() {
  const now = Date.now(), nf = nextFuture();
  let html = "", last = "";
  PLAN.forEach(([time, ml, period], i) => {
    if (period !== last) { html += '<div class="period">' + period + "</div>"; last = period; }
    const taken = !!state.taken[i], late = !taken && doseDate(i).getTime() <= now;
    const cls = "dose" + (taken ? " taken" : "") + (late ? " late" : "") + (!taken && !late && i === nf.i && nf.at.getDate() === new Date().getDate() ? " next" : "");
    html += '<button type="button" class="' + cls + '" data-i="' + i + '" aria-pressed="' + taken + '"><span class="t">' + time +
      '</span><span class="ml">' + ml + ' ml</span><span class="mark" aria-hidden="true">✓</span></button>';
  });
  $("schedule").innerHTML = html;
  $("drinkCount").textContent = takenMl();
  $("goalCount").textContent = TOTAL;
  $("goalFill").style.width = Math.min(100, (takenMl() / TOTAL) * 100) + "%";
}

function updateDisplay() {
  const nf = nextFuture(), now = Date.now();
  const prev = (() => { for (let i = PLAN.length - 1; i >= 0; i--) { const t = doseDate(i).getTime(); if (t <= now) return t; } return doseDate(PLAN.length - 1, -1).getTime(); })();
  const remaining = nf.at.getTime() - now;
  $("timer").textContent = fmt(remaining);
  $("nextDose").textContent = nf.at.getDate() === new Date().getDate()
    ? PLAN[nf.i][0] + " · " + PLAN[nf.i][1] + " ml"
    : "amanhã " + PLAN[nf.i][0] + " · " + PLAN[nf.i][1] + " ml";
  const span = nf.at.getTime() - prev;
  $("timerRing").style.setProperty("--progress", Math.max(0, Math.min(100, ((now - prev) / span) * 100)) + "%");
}

function playChime() {
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") audioContext.resume();
    [660, 880, 660, 880].forEach((f, k) => {
      const t = audioContext.currentTime + k * 0.22, o = audioContext.createOscillator(), g = audioContext.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g); g.connect(audioContext.destination); o.start(t); o.stop(t + 0.42);
    });
  } catch { /* segue só o aviso visual */ }
}

async function showWebNotification(i) {
  if (LN || !("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body: "Tome " + PLAN[i][1] + " ml de água. 💧", tag: "water-reminder", renotify: true, icon: "icons/icon-192.png", badge: "icons/icon-192.png", vibrate: [200, 100, 200] };
  try { const reg = await navigator.serviceWorker?.ready; if (reg) return reg.showNotification("Hora da Água 💧", opts); } catch {}
  try { new Notification("Hora da Água 💧", opts); } catch {}
}

function remind(i) {
  current = i;
  $("reminderTitle").textContent = "Hora de beber " + PLAN[i][1] + " ml!";
  $("reminderText").textContent = "Horário das " + PLAN[i][0] + ". Seu corpo agradece.";
  $("overlay").classList.add("show");
  if (!LN) playChime();
  if (navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch {} }
  showWebNotification(i);
}

function setStatus(t) { $("status").textContent = t; }

function markTaken(i, value = true) {
  state.taken[i] = value; if (!value) delete state.taken[i];
  state.alerted[i] = true;
  if (state.snooze && state.snooze.i === i) state.snooze = null;
  save(); scheduleNative(); renderSchedule(); updateDisplay();
}

function drinkNow() {
  rollover();
  const now = Date.now();
  let i = PLAN.findIndex((_, k) => !state.taken[k] && doseDate(k).getTime() <= now);
  if (i < 0) i = nextFuture().i;
  if (doseDate(i).getTime() > now + 12 * 3600 * 1000 || state.taken[i]) { setStatus("Todos os horários de hoje já foram feitos! 🎉"); return; }
  markTaken(i);
  setStatus(takenMl() >= TOTAL ? "Meta do dia batida! Parabéns! 🎉" : "Boa! " + PLAN[i][1] + " ml registrados.");
}

$("schedule").addEventListener("click", (e) => {
  const b = e.target.closest(".dose"); if (!b) return;
  const i = Number(b.dataset.i);
  markTaken(i, !state.taken[i]);
});
$("drinkButton").addEventListener("click", drinkNow);
$("reminderDrink").addEventListener("click", () => {
  $("overlay").classList.remove("show");
  if (current !== null) { markTaken(current); setStatus("Boa! " + PLAN[current][1] + " ml registrados."); }
  current = null;
});
$("snoozeButton").addEventListener("click", () => {
  $("overlay").classList.remove("show");
  if (current !== null) { state.snooze = { i: current, until: Date.now() + 5 * 60 * 1000 }; save(); scheduleNative(); setStatus("Tudo bem — lembro você em 5 minutos."); }
  current = null;
});
$("toggleButton").addEventListener("click", () => {
  state.enabled = !state.enabled; save(); scheduleNative(); renderToggle();
  setStatus(state.enabled ? "Lembretes ligados." : "Lembretes pausados.");
});
function renderToggle() {
  $("toggleButton").textContent = state.enabled ? "Pausar lembretes" : "Ligar lembretes";
  if (!state.enabled) setStatus("Lembretes pausados.");
}

/* ---------- Android nativo: agenda no sistema, funciona com o app fechado ---------- */
async function scheduleNative() {
  if (!LN) return;
  try {
    const pending = (await LN.getPending()).notifications;
    if (pending.length) await LN.cancel({ notifications: pending });
    if (!state.enabled) return;
    const list = [], now = Date.now();
    for (let off = 0; off < 3; off++) {
      PLAN.forEach(([time, ml], i) => {
        if (off === 0 && state.taken[i]) return;
        const at = doseDate(i, off);
        if (at.getTime() <= now) return;
        list.push({ id: off * 100 + i + 1, title: "Hora da Água 💧", body: "Tome " + ml + " ml de água (" + time + ").",
          schedule: { at, allowWhileIdle: true }, smallIcon: "ic_stat_icon", channelId: "agua-padrao" });
      });
    }
    if (state.snooze && state.snooze.until > now) {
      list.push({ id: 900, title: "Hora da Água 💧", body: "Tome " + PLAN[state.snooze.i][1] + " ml de água.",
        schedule: { at: new Date(state.snooze.until), allowWhileIdle: true }, smallIcon: "ic_stat_icon", channelId: "agua-padrao" });
    }
    if (list.length) await LN.schedule({ notifications: list });
  } catch { /* sem permissão: segue o aviso na tela */ }
}
async function setupNative() {
  if (!LN) return;
  try {
    const perm = await LN.requestPermissions();
    if (perm.display === "granted") { $("notificationStatus").textContent = "Notificações ativadas"; $("notificationButton").textContent = "Testar"; }
    await LN.createChannel?.({ id: "agua-padrao", name: "Lembretes de água", description: "Avisos para beber água", importance: 5, vibration: true });
  } catch {}
  scheduleNative();
}

function refreshNotificationUi() {
  if (LN) return;
  if (!("Notification" in window)) { $("notificationStatus").textContent = "Notificações indisponíveis neste navegador"; $("notificationButton").disabled = true; }
  else if (Notification.permission === "granted") { $("notificationStatus").textContent = "Notificações ativadas"; $("notificationButton").textContent = "Testar"; }
  else if (Notification.permission === "denied") $("notificationStatus").textContent = "Bloqueadas — libere nas configurações do navegador";
}
$("notificationButton").addEventListener("click", async () => {
  if (LN) {
    await LN.requestPermissions();
    LN.schedule({ notifications: [{ id: 999, title: "Hora da Água 💧", body: "Teste: as notificações estão funcionando.", schedule: { at: new Date(Date.now() + 2000) }, smallIcon: "ic_stat_icon", channelId: "agua-padrao" }] });
    return;
  }
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") await Notification.requestPermission();
  refreshNotificationUi();
  if (Notification.permission === "granted") { playChime(); showWebNotification(nextFuture().i); }
});

/* Instalar como app / APK */
let installPrompt;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; $("installBox").classList.add("show"); });
$("installButton").addEventListener("click", async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $("installBox").classList.remove("show"); });
window.addEventListener("appinstalled", () => $("installBox").classList.remove("show"));
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
if (LN || standalone) $("apkLink").hidden = true;
if (LN) $("hint").textContent = "Os lembretes tocam mesmo com o app fechado.";
else if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) $("hint").textContent = "No iPhone: toque em Compartilhar › “Adicionar à Tela de Início”. Mantenha o app aberto para receber lembretes.";

if (!LN && "serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

async function keepAwake() {
  try { if ("wakeLock" in navigator && state.enabled && !wakeLock && !LN) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); } } catch {}
}

function tick() {
  rollover();
  const now = Date.now();
  if (state.enabled && !$("overlay").classList.contains("show")) {
    if (state.snooze && state.snooze.until <= now) { const i = state.snooze.i; state.snooze = null; save(); if (!state.taken[i]) return remind(i); }
    for (let i = 0; i < PLAN.length; i++) {
      const t = doseDate(i).getTime();
      if (!state.taken[i] && !state.alerted[i] && t <= now) {
        state.alerted[i] = true; save();
        if (now - t <= LATE_LIMIT) { remind(i); break; }
      }
    }
  }
  updateDisplay();
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { rollover(); renderSchedule(); keepAwake(); scheduleNative(); tick(); } });

rollover(); renderToggle(); renderSchedule(); refreshNotificationUi(); keepAwake(); setupNative(); updateDisplay();
setStatus(state.enabled ? "Lembretes ligados. Você consegue!" : "Lembretes pausados.");
setInterval(() => { tick(); if (new Date().getSeconds() === 0) renderSchedule(); }, 500);
