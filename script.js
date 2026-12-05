"use strict";

// Öffentliche Einstellungen. Hier stehen bewusst KEINE Namen und KEINE E-Mail-Adressen.
// Namen pflegst du lokal in einladung.json; link-erstellen.ps1 erzeugt daraus
// einladung.public.json (nur Hash + verschlüsselter Absendername).
// Die Empfängeradresse ist nur im Formspree-Konto hinterlegt.
const CONFIG = Object.freeze({
  formspreeEndpoint: "https://formspree.io/f/xpqgyogz",
  inviteFile: "einladung.public.json",
  websiteTitle: "Date Planner",
  meetingDurationHours: 5,
  defaultTheme: "auto",
  pbkdf2Iterations: 300000
});

const ACTIVITIES = [
  ["Kaffee trinken", "☕"], ["Spaziergang", "🌷"], ["Minigolf", "⛳"],
  ["Bowling", "🎳"], ["Escape Room", "🗝️"], ["Picknick", "🧺"],
  ["Sonnenuntergang", "🌅"], ["Cocktailbar", "🍹"], ["Frühstück", "🥐"],
  ["Brunch", "🥞"], ["Überraschung", "🎁"]
];
const RESTAURANTS = [
  ["Italienisch", "🍝"], ["Sushi", "🍣"], ["Burger", "🍔"],
  ["Steak", "🥩"], ["Asiatisch", "🥢"], ["Tapas", "🫒"],
  ["Café", "🧁"], ["Pizza", "🍕"], ["Fine Dining", "🥂"], ["Etwas anderes", "💡"]
];
const STORAGE_KEY = "datePlannerProgressV1";
const THEME_KEY = "datePlannerTheme";
const ACCESS_KEY = "datePlannerUnlockedV3";
const STEP_NAMES = ["Zeitpunkt", "Aktivität", "Restaurant", "Nachricht", "Zusammenfassung"];
const B64URL = /^[A-Za-z0-9_-]+$/;
const initialState = () => ({ step: 1, date: "", time: "", activity: "", restaurant: "", other: "", message: "" });
let state = initialState();
let countdownTimer = null;
let invite = null; // { salt, check, iv, von } aus einladung.public.json
let sender = "";   // erst nach richtiger Namenseingabe entschlüsselt
let alreadySent = false;

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

// ---------- Einladung (Daten nur im URL-Fragment, nie im Quellcode) ----------

function cleanDisplayName(value) {
  return String(value || "").replace(/[\u0000-\u001f\u007f<>"'`\\]/g, "").trim().slice(0, 40);
}

function normalizeName(value) {
  return value.normalize("NFC").trim().toLocaleLowerCase("de-DE");
}

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

// PBKDF2 liefert 64 Byte: die ersten 32 zum Prüfen des Namens, die letzten 32 als AES-Schlüssel.
async function deriveSecrets(name, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(normalizeName(name)), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: CONFIG.pbkdf2Iterations, hash: "SHA-256" }, material, 512));
  return { check: toBase64Url(bits.slice(0, 32)), key: bits.slice(32, 64) };
}

async function loadInvite() {
  try {
    const response = await fetch(CONFIG.inviteFile, { cache: "no-store", credentials: "omit" });
    if (!response.ok) return;
    const data = await response.json();
    const valid = data && typeof data === "object"
      && ["salt", "check", "iv"].every(field => typeof data[field] === "string" && B64URL.test(data[field]))
      && typeof data.von === "string" && (data.von === "" || B64URL.test(data.von))
      && fromBase64Url(data.salt).length === 16 && fromBase64Url(data.check).length === 32 && fromBase64Url(data.iv).length === 16;
    if (valid) invite = { salt: data.salt, check: data.check, iv: data.iv, von: data.von };
  } catch {
    invite = null;
  }
}

async function decryptSender(key) {
  if (!invite.von) return "";
  try {
    const aesKey = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: fromBase64Url(invite.iv) }, aesKey, fromBase64Url(invite.von));
    return cleanDisplayName(new TextDecoder().decode(plain));
  } catch {
    return "";
  }
}

async function unlockWithName(value) {
  if (!invite || !normalizeName(value)) return false;
  const { check, key } = await deriveSecrets(value, fromBase64Url(invite.salt));
  if (check !== invite.check) return false;
  sender = await decryptSender(key);
  sessionStorage.setItem(ACCESS_KEY, JSON.stringify({ salt: invite.salt, from: sender }));
  return true;
}

function restoreSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ACCESS_KEY));
    if (saved && saved.salt === invite.salt) { sender = cleanDisplayName(saved.from); return true; }
  } catch {
    sessionStorage.removeItem(ACCESS_KEY);
  }
  return false;
}

function senderName() {
  return sender;
}

function applyPersonalization() {
  $("#footer-name").textContent = sender ? ` von ${sender}` : "";
  $("#email-button-label").textContent = defaultSendLabel();
}

function showMissingInvite() {
  $("#gate-lead").textContent = "Diese Einladung ist gerade nicht verfügbar. Versuch es bitte später noch einmal.";
  $("#name-form").hidden = true;
  $(".privacy-note", $("#gate")).hidden = true;
}

// ---------- Darstellung & Ablauf ----------

function setTheme(theme) {
  if (!["auto", "light", "dark"].includes(theme)) theme = "auto";
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  const effectiveDark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  $("meta[name='theme-color']").content = effectiveDark ? "#2a0f1f" : "#fff0f6";
}

function cycleTheme() {
  const current = document.documentElement.dataset.theme;
  setTheme(current === "auto" ? "light" : current === "light" ? "dark" : "auto");
  showToast(`Farbschema: ${{ auto: "System", light: "Hell", dark: "Dunkel" }[document.documentElement.dataset.theme]}`);
}

function unlockPlanner({ fresh = false } = {}) {
  applyPersonalization();
  $("#gate").hidden = true;
  $("#gate").classList.remove("active");
  $("#planner").hidden = false;
  document.title = `${CONFIG.websiteTitle} · für dich`;

  const saved = restoreProgress();
  if (!fresh && saved && hasMeaningfulProgress(saved)) {
    $("#intro").hidden = true;
    $("#resume-prompt").hidden = false;
    setTimeout(() => $("#resume-continue").focus(), 100);
  } else {
    $("#intro").hidden = false;
    setTimeout(() => $("#start-button").focus(), 100);
  }
  createHeartBurst();
}

function startWizard(reset = false) {
  if (reset) {
    state = initialState();
    alreadySent = false;
    localStorage.removeItem(STORAGE_KEY);
    syncInputs();
  }
  $("#intro").hidden = true;
  $("#resume-prompt").hidden = true;
  $("#wizard").hidden = false;
  showStep(state.step || 1);
}

function hasMeaningfulProgress(saved) {
  return saved && (saved.step > 1 || saved.date || saved.time || saved.activity || saved.restaurant || saved.message);
}

function saveProgress() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function pickString(value, maxLength, allowed) {
  const text = typeof value === "string" ? value.slice(0, maxLength) : "";
  return allowed && !allowed.includes(text) ? "" : text;
}

function restoreProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || typeof saved !== "object") return null;
    // Nur bekannte Felder mit erwarteten Typen/Werten übernehmen.
    state = {
      step: Math.min(5, Math.max(1, Number(saved.step) || 1)),
      date: /^\d{4}-\d{2}-\d{2}$/.test(saved.date) ? saved.date : "",
      time: /^\d{2}:\d{2}$/.test(saved.time) ? saved.time : "",
      activity: pickString(saved.activity, 40, ACTIVITIES.map(([label]) => label)),
      restaurant: pickString(saved.restaurant, 40, RESTAURANTS.map(([label]) => label)),
      other: pickString(saved.other, 100),
      message: pickString(saved.message, 500)
    };
    syncInputs();
    return state;
  } catch {
    localStorage.removeItem(STORAGE_KEY);
    return null;
  }
}

function resetPlanner() {
  if (!confirm("Möchtest du deine bisherige Auswahl wirklich löschen und neu beginnen?")) return;
  clearInterval(countdownTimer);
  state = initialState();
  alreadySent = false;
  localStorage.removeItem(STORAGE_KEY);
  syncInputs();
  startWizard();
  showToast("Alles bereit für einen neuen Plan.");
}

function syncInputs() {
  $("#date-input").value = state.date;
  $("#time-input").value = state.time;
  $("#other-input").value = state.other;
  $("#message-input").value = state.message;
  $("#char-count").textContent = state.message.length;
  updateChoiceUI("activity", state.activity);
  updateChoiceUI("restaurant", state.restaurant);
  $("#other-field").hidden = state.restaurant !== "Etwas anderes";
}

function updateProgressBar() {
  const percentage = state.step * 20;
  $("#progress-fill").style.width = `${percentage}%`;
  $(".progress-track").setAttribute("aria-valuenow", state.step);
  $("#step-label").textContent = `Schritt ${state.step} von 5`;
  $("#step-name").textContent = STEP_NAMES[state.step - 1];
  $("#back-button").hidden = state.step === 1;
  $("#next-button").hidden = state.step === 5;
}

function showStep(step) {
  state.step = Math.min(5, Math.max(1, step));
  $$(".step").forEach(section => {
    const active = Number(section.dataset.step) === state.step;
    section.hidden = !active;
    section.classList.toggle("active", active);
  });
  updateProgressBar();
  if (state.step === 5) {
    renderSummary();
    startCountdown();
    launchConfetti();
    updateSendButton();
  }
  saveProgress();
  const heading = $(`.step[data-step="${state.step}"] h2`);
  heading?.setAttribute("tabindex", "-1");
  heading?.focus({ preventScroll: true });
  scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

function validateCurrentStep() {
  const error = $(`.step[data-step="${state.step}"] .step-error`);
  if (error) error.textContent = "";
  if (state.step === 1) {
    state.date = $("#date-input").value;
    state.time = $("#time-input").value;
    if (!state.date || !state.time) return setStepError("Bitte wähle ein Datum und eine Uhrzeit aus.");
    if (getMeetingDate() <= new Date()) return setStepError("Dieser Zeitpunkt liegt schon in der Vergangenheit. Such bitte einen zukünftigen aus.");
  }
  if (state.step === 2 && !state.activity) return setStepError("Wähle bitte eine Aktivität aus, die dir gefällt.");
  if (state.step === 3) {
    if (!state.restaurant) return setStepError("Wähle bitte eine kulinarische Richtung aus.");
    state.other = $("#other-input").value.trim();
    if (state.restaurant === "Etwas anderes" && !state.other) return setStepError("Verrätst du mir noch deinen eigenen Vorschlag?");
  }
  state.message = $("#message-input").value.trim();
  saveProgress();
  return true;
}

function setStepError(message) {
  const error = $(`.step[data-step="${state.step}"] .step-error`);
  if (error) error.textContent = message;
  return false;
}

function makeChoices(containerId, values, stateKey) {
  const container = $(`#${containerId}`);
  const fragment = document.createDocumentFragment();
  values.forEach(([label, icon], index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice";
    button.dataset.value = label;
    button.dataset.group = stateKey;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", "false");
    button.tabIndex = index === 0 ? 0 : -1;
    const iconSpan = document.createElement("span");
    iconSpan.className = "choice-icon"; iconSpan.setAttribute("aria-hidden", "true"); iconSpan.textContent = icon;
    const labelSpan = document.createElement("span");
    labelSpan.className = "choice-label"; labelSpan.textContent = label;
    button.append(iconSpan, labelSpan);
    button.addEventListener("click", () => selectChoice(stateKey, label));
    button.addEventListener("keydown", handleChoiceKeys);
    fragment.append(button);
  });
  container.append(fragment);
}

function selectChoice(group, value) {
  state[group] = value;
  if (group === "restaurant" && value !== "Etwas anderes") state.other = "";
  updateChoiceUI(group, value);
  $("#other-field").hidden = state.restaurant !== "Etwas anderes";
  if (state.restaurant === "Etwas anderes") setTimeout(() => $("#other-input").focus(), 120);
  saveProgress();
}

function updateChoiceUI(group, value) {
  $$(`.choice[data-group="${group}"]`).forEach(button => {
    const selected = button.dataset.value === value;
    button.setAttribute("aria-checked", String(selected));
    button.tabIndex = selected || (!value && button === $$(`.choice[data-group="${group}"]`)[0]) ? 0 : -1;
  });
}

function handleChoiceKeys(event) {
  if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
  event.preventDefault();
  const choices = $$(`.choice[data-group="${event.currentTarget.dataset.group}"]`);
  const direction = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1;
  const target = choices[(choices.indexOf(event.currentTarget) + direction + choices.length) % choices.length];
  target.focus(); target.click();
}

function getMeetingDate() {
  return new Date(`${state.date}T${state.time}:00`);
}

function formatDate(date) {
  return new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).format(date);
}

function renderSummary() {
  const rows = [
    ["Datum", state.date ? formatDate(getMeetingDate()) : "–"], ["Uhrzeit", state.time ? `${state.time} Uhr` : "–"],
    ["Aktivität", state.activity || "–"], ["Restaurant", state.restaurant || "–"]
  ];
  if (state.other) rows.push(["Eigener Vorschlag", state.other]);
  rows.push(["Deine Nachricht", state.message || "Keine Nachricht – Vorfreude reicht völlig."]);
  $("#summary").replaceChildren(...rows.map(([term, value]) => {
    const wrapper = document.createElement("div");
    const dt = document.createElement("dt"); const dd = document.createElement("dd");
    dt.textContent = term; dd.textContent = value; wrapper.append(dt, dd); return wrapper;
  }));
  $("#config-warning").hidden = isFormspreeConfigured();
}

function startCountdown() {
  clearInterval(countdownTimer);
  const update = () => {
    const diff = getMeetingDate() - new Date();
    if (diff <= 0) { $("#countdown").textContent = "Heute ist es so weit! 💖"; clearInterval(countdownTimer); return; }
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor(diff % 86400000 / 3600000);
    const minutes = Math.floor(diff % 3600000 / 60000);
    $("#countdown").textContent = `Noch ${days ? `${days} Tag${days === 1 ? "" : "e"}, ` : ""}${hours} Std. und ${minutes} Min. bis zu unserem Date.`;
  };
  update(); countdownTimer = setInterval(update, 60000);
}

// ---------- Kalender ----------

function calendarDescription() {
  return [`Aktivität: ${state.activity}`, `Restaurant: ${state.restaurant}`, state.other && `Eigener Vorschlag: ${state.other}`, state.message && `Nachricht: ${state.message}`].filter(Boolean).join("\n");
}

function toICSDate(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeICS(value) {
  return value.replace(/\r\n?/g, "\n").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function createICS() {
  const start = getMeetingDate();
  if (Number.isNaN(start.getTime())) { showToast("Bitte zuerst Datum und Uhrzeit auswählen."); return; }
  const end = new Date(start.getTime() + CONFIG.meetingDurationHours * 3600000);
  const uid = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}@dateplanner`;
  const summary = senderName() ? `Date mit ${senderName()}` : "Unser Date";
  const content = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Date Planner//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${toICSDate(new Date())}`, `DTSTART:${toICSDate(start)}`, `DTEND:${toICSDate(end)}`, `SUMMARY:${escapeICS(summary)}`, `DESCRIPTION:${escapeICS(calendarDescription())}`, "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob); link.download = "unser-date.ics"; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast("Kalenderdatei wurde erstellt.");
}

// ---------- Versand ----------

function isFormspreeConfigured() {
  return /^https:\/\/formspree\.io\/f\/[a-zA-Z0-9]+$/.test(CONFIG.formspreeEndpoint)
    && !CONFIG.formspreeEndpoint.includes("DEINE_FORM_ID");
}

function buildEmailBody() {
  const greeting = senderName() ? `Hallo ${senderName()},` : "Hallo,";
  return [greeting, "", "hier ist meine Auswahl für unser Date:", "", `Datum: ${formatDate(getMeetingDate())}`, `Uhrzeit: ${state.time} Uhr`, `Aktivität: ${state.activity}`, `Restaurant: ${state.restaurant}`, ...(state.other ? [`Eigener Vorschlag: ${state.other}`] : []), `Persönliche Nachricht: ${state.message || "–"}`, "", "Ich freue mich!"]
    .join("\n");
}

// Ersatz für den alten mailto-Link: keine E-Mail-Adresse im Code nötig.
async function copyFallback() {
  try {
    await navigator.clipboard.writeText(buildEmailBody());
    showToast("Deine Auswahl wurde kopiert – schick sie mir einfach per Nachricht. ♥");
  } catch {
    showToast("Kopieren nicht möglich – mach am besten einen Screenshot der Zusammenfassung.");
  }
}

function defaultSendLabel() {
  return senderName() ? `Auswahl direkt an ${senderName()} senden` : "Auswahl direkt senden";
}

function updateSendButton() {
  $("#email-button").disabled = alreadySent;
  $("#email-button-label").textContent = alreadySent ? "Bereits gesendet ✓" : defaultSendLabel();
}

async function sendEmail() {
  if (alreadySent) return;
  if (!isFormspreeConfigured()) {
    await copyFallback();
    return;
  }

  const button = $("#email-button"), label = $("#email-button-label");
  button.disabled = true;
  label.textContent = "Wird gesendet …";

  try {
    const response = await fetch(CONFIG.formspreeEndpoint, {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      referrerPolicy: "no-referrer",
      credentials: "omit",
      body: JSON.stringify({
        _subject: "Unser Date",
        datum: formatDate(getMeetingDate()),
        uhrzeit: `${state.time} Uhr`,
        aktivitaet: state.activity,
        restaurant: state.restaurant,
        eigener_vorschlag: state.other || "–",
        nachricht: state.message || "–",
        message: buildEmailBody()
      })
    });
    if (!response.ok) throw new Error(`Formspree antwortete mit Status ${response.status}`);
    alreadySent = true;
    label.textContent = "Erfolgreich gesendet ✓";
    showToast("Deine Auswahl wurde gesendet. ♥");
  } catch {
    label.textContent = defaultSendLabel();
    button.disabled = false;
    showToast("Direktversand fehlgeschlagen. Bitte versuche es erneut.");
    if (confirm("Der direkte Versand hat nicht geklappt. Soll deine Auswahl stattdessen in die Zwischenablage kopiert werden?")) await copyFallback();
  }
}

// ---------- Effekte ----------

function createHeartBurst() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const symbols = ["💖", "💕", "🌸", "💗", "🌷", "♥", "💘", "🌹"];
  for (let i = 0; i < 22; i++) {
    const heart = document.createElement("span");
    heart.textContent = symbols[i % symbols.length]; heart.style.cssText = `position:fixed;z-index:60;left:50%;top:50%;font-size:${1 + Math.random() * 1.4}rem;color:var(--primary);pointer-events:none;transition:transform 1.4s cubic-bezier(.2,.8,.2,1),opacity 1.4s;`;
    document.body.append(heart);
    requestAnimationFrame(() => { heart.style.transform = `translate(${(Math.random()-.5)*520}px,${(Math.random()-.65)*440}px) rotate(${(Math.random()-.5)*120}deg) scale(${.6+Math.random()})`; heart.style.opacity = "0"; });
    setTimeout(() => heart.remove(), 1500);
  }
}

function launchConfetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = $("#confetti"), context = canvas.getContext("2d");
  canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio; context.scale(devicePixelRatio, devicePixelRatio);
  const colors = ["#e0407f", "#ff6fa8", "#ff9ccc", "#ffc4e1", "#ff4d94"];
  const symbols = ["♥", "♥", "♥", "❀", "✿", "🌸", "💖"];
  const pieces = Array.from({ length: 90 }, () => ({ x: Math.random()*innerWidth, y:-20-Math.random()*300, size:12+Math.random()*16, speed:1.5+Math.random()*2.5, drift:(Math.random()-.5)*1.6, turn:Math.random()*6, spin:(Math.random()-.5)*.08, color:colors[Math.floor(Math.random()*colors.length)], symbol:symbols[Math.floor(Math.random()*symbols.length)] }));
  context.textAlign = "center"; context.textBaseline = "middle";
  let frame = 0;
  function draw() {
    context.clearRect(0,0,innerWidth,innerHeight);
    pieces.forEach(p => { p.y += p.speed; p.x += p.drift + Math.sin((frame + p.turn * 40) / 25) * .6; p.turn += p.spin; context.save(); context.translate(p.x,p.y); context.rotate(p.turn); context.fillStyle=p.color; context.font=`${p.size}px sans-serif`; context.fillText(p.symbol,0,0); context.restore(); });
    if (frame++ < 320) requestAnimationFrame(draw); else context.clearRect(0,0,innerWidth,innerHeight);
  } draw();
}

function showToast(message) {
  const toast = $("#toast"); toast.textContent = message; toast.classList.add("show");
  clearTimeout(showToast.timer); showToast.timer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function addRipple(event) {
  const button = event.currentTarget, rect = button.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height), wave = document.createElement("span");
  wave.className = "ripple-wave"; wave.style.width = wave.style.height = `${size}px`;
  wave.style.left = `${event.clientX - rect.left - size/2}px`; wave.style.top = `${event.clientY - rect.top - size/2}px`;
  button.append(wave); setTimeout(() => wave.remove(), 600);
}

function initializeParticles() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const fragment = document.createDocumentFragment();
  const symbols = ["♥", "💕", "🌸", "♡", "🌷", "💗", "✿", "🌹", "💖", "❀"];
  for (let i=0;i<28;i++) {
    const p=document.createElement("span"), inner=document.createElement("span");
    p.className="particle"; inner.textContent=symbols[i % symbols.length]; p.append(inner);
    p.style.left=`${Math.random()*100}%`; p.style.setProperty("--size", `${.8+Math.random()*1.4}rem`);
    p.style.animationDuration=`${14+Math.random()*16}s`; p.style.animationDelay=`-${Math.random()*25}s`;
    inner.style.animationDelay=`-${Math.random()*3}s`;
    fragment.append(p);
  }
  $("#particles").append(fragment);
}


// ---------- Start ----------

async function init() {
  document.title = CONFIG.websiteTitle;
  $("#brand-title").textContent = CONFIG.websiteTitle;
  setTheme(localStorage.getItem(THEME_KEY) || CONFIG.defaultTheme);
  $("#theme-toggle").addEventListener("click", cycleTheme);
  // Verhindert, dass das Formular den Namen als URL-Parameter abschickt, solange die Einladung noch lädt.
  $("#name-form").addEventListener("submit", event => event.preventDefault());
  initializeParticles();

  if (!window.isSecureContext || !crypto.subtle) {
    $("#gate-lead").textContent = "Bitte öffne die Seite über https.";
    $("#name-form").hidden = true;
    return;
  }

  await loadInvite();
  if (!invite) { showMissingInvite(); return; }

  makeChoices("activity-choices", ACTIVITIES, "activity");
  makeChoices("restaurant-choices", RESTAURANTS, "restaurant");
  const today = new Date(); today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  $("#date-input").min = today.toISOString().slice(0,10);

  let checking = false;
  $("#name-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (checking) return;
    checking = true;
    const input = $("#name-input"), error = $("#name-error"), submit = $("#name-form button[type='submit']");
    submit.disabled = true;
    try {
      if (await unlockWithName(input.value)) { error.textContent = ""; unlockPlanner(); }
      else { error.textContent = "Diese Einladung scheint leider nicht für dich bestimmt zu sein."; input.select(); }
    } finally {
      checking = false; submit.disabled = false;
    }
  });
  $("#start-button").addEventListener("click", () => startWizard(true));
  $("#resume-continue").addEventListener("click", () => startWizard());
  $("#resume-new").addEventListener("click", () => startWizard(true));
  $("#reset-button").addEventListener("click", resetPlanner);
  $("#next-button").addEventListener("click", () => { if (validateCurrentStep()) showStep(state.step + 1); });
  $("#back-button").addEventListener("click", () => { syncStateFromFields(); showStep(state.step - 1); });
  $("#date-input").addEventListener("change", syncStateFromFields);
  $("#time-input").addEventListener("change", syncStateFromFields);
  $("#other-input").addEventListener("input", syncStateFromFields);
  $("#message-input").addEventListener("input", () => { syncStateFromFields(); $("#char-count").textContent = $("#message-input").value.length; });
  $("#message-inspiration").addEventListener("click", () => {
    const ideas = ["Ich freue mich jetzt schon auf die Zeit mit dir. 💕", "Klingt nach einem ziemlich guten Plan, finde ich. 🌸", "Eine kleine Überraschung darf trotzdem noch bleiben. 🎁", "Ich zähle schon die Tage! 💖", "Mit dir wird jeder Tag ein bisschen rosa. 🌷"];
    $("#message-input").value = ideas[Math.floor(Math.random()*ideas.length)]; syncStateFromFields(); $("#char-count").textContent = state.message.length;
  });
  $("#calendar-button").addEventListener("click", createICS);
  $("#email-button").addEventListener("click", sendEmail);
  $$(".ripple").forEach(button => button.addEventListener("pointerdown", addRipple));

  if (restoreSession()) unlockPlanner();
  else setTimeout(() => $("#name-input").focus(), 250);
}

function syncStateFromFields() {
  state.date = $("#date-input").value; state.time = $("#time-input").value;
  state.other = $("#other-input").value.trim(); state.message = $("#message-input").value;
  saveProgress();
}

document.addEventListener("DOMContentLoaded", init);
