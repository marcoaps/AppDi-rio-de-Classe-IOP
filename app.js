const $ = (id) => document.getElementById(id);
const timerEl = $("timer");
const timerLabel = $("timerLabel");
const statusEl = $("status");
const toggleButton = $("toggleButton");
const intervalInput = $("intervalInput");
const goalInput = $("goalInput");
const startInput = $("startInput");
const endInput = $("endInput");
const timerRing = $("timerRing");
const overlay = $("overlay");
const drinkCountEl = $("drinkCount");
const goalCountEl = $("goalCount");
const goalFill = $("goalFill");
const notificationButton = $("notificationButton");
const notificationStatus = $("notificationStatus");

const STORE = "hora-da-agua";
const defaults = { running: false, nextDue: 0, minutes: 30, goal: 8, start: 7, end: 22, day: "", drinks: 0 };
let state = { ...defaults, ...safeParse(localStorage.getItem(STORE)) };
let intervalMs = state.minutes * 60 * 1000;
let audioContext;
let wakeLock = null;

function safeParse(text) {
  try { return JSON.parse(text) || {}; } catch { return {}; }
}

function save() {
  localStorage.setItem(STORE, JSON.stringify(state));
}

function today() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || value === "") return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function readSettings() {
  state.minutes = clamp(intervalInput.value, 1, 240, 30);
  state.goal = clamp(goalInput.value, 1, 30, 8);
  state.start = clamp(startInput.value, 0, 23, 7);
  state.end = clamp(endInput.value, 1, 24, 22);
  if (state.end <= state.start) state.end = Math.min(24, state.start + 1);
  intervalInput.value = state.minutes;
  goalInput.value = state.goal;
  startInput.value = state.start;
  endInput.value = state.end;
  intervalMs = state.minutes * 60 * 1000;
}

function rolloverDay() {
  if (state.day !== today()) {
    state.day = today();
    state.drinks = 0;
    save();
  }
}

function renderDrinks() {
  rolloverDay();
  drinkCountEl.textContent = state.drinks;
  goalCountEl.textContent = state.goal;
  goalFill.style.width = Math.min(100, (state.drinks / state.goal) * 100) + "%";
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
}

function updateDisplay() {
  if (!state.running) {
    timerEl.textContent = formatTime(intervalMs);
    timerLabel.textContent = "Próximo lembrete";
    timerRing.style.setProperty("--progress", "0%");
    return;
  }
  const remaining = Math.max(0, state.nextDue - Date.now());
  timerEl.textContent = formatTime(remaining);
  timerLabel.textContent = "Tempo restante";
  const progress = Math.max(0, Math.min(100, ((intervalMs - remaining) / intervalMs) * 100));
  timerRing.style.setProperty("--progress", progress + "%");
}

function inActiveHours() {
  const h = new Date().getHours();
  return h >= state.start && h < state.end;
}

/* Mantém a tela acesa enquanto o lembrete está ativo (ajuda a disparar no horário) */
async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator && state.running && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    }
  } catch { /* sem suporte ou negado */ }
}

function releaseWakeLock() {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

function startTimer() {
  readSettings();
  state.nextDue = Date.now() + intervalMs;
  state.running = true;
  save();
  scheduleNative();
  toggleButton.textContent = "Pausar";
  statusEl.textContent = "Lembrete ativo. Você consegue!";
  requestWakeLock();
  updateDisplay();
}

function pauseTimer() {
  state.running = false;
  save();
  scheduleNative();
  toggleButton.textContent = "Começar";
  statusEl.textContent = "O lembrete está pausado.";
  releaseWakeLock();
  updateDisplay();
}

function playChime() {
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") audioContext.resume();
    [660, 880, 660, 880].forEach((frequency, index) => {
      const t = audioContext.currentTime + index * 0.22;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.2, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(t);
      oscillator.stop(t + 0.42);
    });
  } catch { /* o lembrete visual continua disponível */ }
}

async function showNotification() {
  if (window.Capacitor?.isNativePlatform?.()) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const options = {
    body: "Faça uma pausa e tome alguns goles. 💧",
    tag: "water-reminder",
    renotify: true,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    vibrate: [200, 100, 200, 100, 200]
  };
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg) { await reg.showNotification("Hora da Água 💧", options); return; }
  } catch { /* tenta o método direto */ }
  try { new Notification("Hora da Água 💧", options); } catch { /* ignora */ }
}

function remind() {
  overlay.classList.add("show");
  statusEl.textContent = "Seu lembrete chegou: hora de se hidratar!";
  if (!LN) playChime();
  if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
  showNotification();
}

function registerDrink() {
  rolloverDay();
  state.drinks += 1;
  overlay.classList.remove("show");
  readSettings();
  if (state.running) {
    state.nextDue = Date.now() + intervalMs;
    statusEl.textContent = state.drinks >= state.goal
      ? "Meta do dia batida! Parabéns! 🎉"
      : "Boa! Próximo lembrete programado.";
  } else {
    statusEl.textContent = "Boa! Copo registrado.";
  }
  save();
  scheduleNative();
  renderDrinks();
  updateDisplay();
}

toggleButton.addEventListener("click", () => (state.running ? pauseTimer() : startTimer()));
$("drinkButton").addEventListener("click", registerDrink);
$("reminderDrink").addEventListener("click", registerDrink);

$("snoozeButton").addEventListener("click", () => {
  overlay.classList.remove("show");
  if (state.running) {
    state.nextDue = Date.now() + 5 * 60 * 1000;
    save();
    scheduleNative();
    statusEl.textContent = "Tudo bem — vou lembrar você em 5 minutos.";
    updateDisplay();
  }
});

[intervalInput, goalInput, startInput, endInput].forEach((input) => {
  input.addEventListener("change", () => {
    readSettings();
    if (state.running) state.nextDue = Date.now() + intervalMs;
    save();
    scheduleNative();
    renderDrinks();
    updateDisplay();
    statusEl.textContent = state.running ? "Configuração atualizada." : "Configuração atualizada. Comece quando quiser.";
  });
});


/* ---------- Android nativo (Capacitor): lembretes agendados no sistema ---------- */
const LN = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.LocalNotifications : null;

async function scheduleNative() {
  if (!LN) return;
  try {
    await LN.cancel({ notifications: (await LN.getPending()).notifications });
    if (!state.running) return;
    const list = [];
    const limit = Date.now() + 72 * 3600 * 1000;
    let t = state.nextDue;
    while (t < limit && list.length < 120) {
      const h = new Date(t).getHours();
      if (t > Date.now() && h >= state.start && h < state.end) {
        list.push({
          id: list.length + 1,
          title: "Hora da Água 💧",
          body: "Faça uma pausa e tome alguns goles.",
          schedule: { at: new Date(t), allowWhileIdle: true },
          smallIcon: "ic_stat_icon",
          channelId: "agua-padrao"
        });
      }
      t += intervalMs;
    }
    if (list.length) await LN.schedule({ notifications: list });
  } catch { /* sem permissão ou erro: o timer na tela continua */ }
}

async function setupNative() {
  if (!LN) return;
  try {
    const perm = await LN.requestPermissions();
    if (perm.display === "granted") {
      notificationStatus.textContent = "Notificações ativadas";
      notificationButton.textContent = "Testar";
    }
    await LN.createChannel?.({ id: "agua-padrao", name: "Lembretes de água", description: "Avisos para beber água", importance: 5, vibration: true });
  } catch { /* ignora */ }
  scheduleNative();
}

function refreshNotificationUi() {
  if (LN) return;
  if (!("Notification" in window)) {
    notificationStatus.textContent = "Notificações indisponíveis neste navegador";
    notificationButton.disabled = true;
  } else if (Notification.permission === "granted") {
    notificationStatus.textContent = "Notificações ativadas";
    notificationButton.textContent = "Testar";
  } else if (Notification.permission === "denied") {
    notificationStatus.textContent = "Bloqueadas — libere nas configurações do navegador";
  }
}

notificationButton.addEventListener("click", async () => {
  if (LN) {
    await LN.requestPermissions();
    LN.schedule({ notifications: [{ id: 999, title: "Hora da Água 💧", body: "Teste: as notificações estão funcionando.", schedule: { at: new Date(Date.now() + 2000) }, smallIcon: "ic_stat_icon", channelId: "agua-padrao" }] });
    return;
  }
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") await Notification.requestPermission();
  refreshNotificationUi();
  if (Notification.permission === "granted") { playChime(); showNotification(); }
});

/* Instalar como app */
let installPrompt;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("installBox").classList.add("show");
});
$("installButton").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("installBox").classList.remove("show");
});
window.addEventListener("appinstalled", () => $("installBox").classList.remove("show"));

if (LN || standaloneApp()) $("apkLink").hidden = true;
if (LN) { $("hint").textContent = "Os lembretes tocam mesmo com o app fechado."; }
function standaloneApp() { return window.matchMedia("(display-mode: standalone)").matches; }
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
if (!LN && isIos && !standalone) {
  $("hint").textContent = "No iPhone: toque em Compartilhar › “Adicionar à Tela de Início” para instalar. Mantenha o app aberto para receber lembretes.";
}

if (!LN && "serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

function tick() {
  if (state.running && Date.now() >= state.nextDue) {
    state.nextDue = Date.now() + intervalMs;
    save();
    scheduleNative();
    if (inActiveHours()) remind();
    else statusEl.textContent = "Fora do horário de lembretes (" + state.start + "h–" + state.end + "h).";
  }
  updateDisplay();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    rolloverDay();
    renderDrinks();
    if (state.running) requestWakeLock();
    tick();
  }
});

/* Estado inicial */
intervalInput.value = state.minutes;
goalInput.value = state.goal;
startInput.value = state.start;
endInput.value = state.end;
readSettings();
renderDrinks();
refreshNotificationUi();
if (state.running) {
  toggleButton.textContent = "Pausar";
  statusEl.textContent = "Lembrete ativo. Você consegue!";
  requestWakeLock();
}
setupNative();
setInterval(tick, 250);
updateDisplay();
