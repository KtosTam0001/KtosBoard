// shortcuts.js – globalne skróty klawiszowe (działają też, gdy okno jest zminimalizowane,
// w grze albo na Discordzie). Rejestruje je Windows, więc dwa programy nie mogą mieć
// tego samego skrótu – wtedy rejestracja się nie udaje i pokazujemy komunikat.

const { globalShortcut } = require('electron');
const store = require('./store');

let onTrigger = () => {};   // co zrobić po naciśnięciu skrótu (ustawia main.js)
let failed = [];            // skróty, których nie udało się zarejestrować przy starcie
let suspended = false;      // wstrzymane na czas wpisywania nowego skrótu

// Skróty zapisane w ustawieniach (a nie przy dźwiękach): typ → klucz ustawień i nazwa
const SETTING_SHORTCUTS = {
  stopAll: { key: 'stopAllShortcut', label: '„Zatrzymaj wszystko”' },
  micToggle: { key: 'micToggleShortcut', label: '„Wycisz / włącz mikrofon”' }
};

// Lista wszystkich przypisanych skrótów: [{ accel, target, label }]
// target = { type: 'sound', id }, { type: 'stopAll' } albo { type: 'micToggle' }
function allAssignments() {
  const list = [];
  const settings = store.getSettings();
  for (const [type, info] of Object.entries(SETTING_SHORTCUTS)) {
    if (settings[info.key]) list.push({ accel: settings[info.key], target: { type }, label: info.label });
  }
  for (const s of store.getSounds()) {
    if (s.shortcut) list.push({ accel: s.shortcut, target: { type: 'sound', id: s.id }, label: `„${s.name}”` });
  }
  return list;
}

// Porównanie skrótów bez względu na wielkość liter (Ctrl+A = ctrl+a)
function same(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

function sameTarget(a, b) {
  return a.type === b.type && a.id === b.id;
}

// Rejestracja jednego skrótu w Windowsie. Zwraca true/false.
function registerOne(accel, target) {
  try {
    return globalShortcut.register(accel, () => onTrigger(target));
  } catch {
    return false;   // np. niepoprawny zapis skrótu
  }
}

// Wyrejestrowanie wszystkiego i ponowna rejestracja z danych.
// Wywoływane przy starcie i po usunięciu dźwięku.
function registerAll() {
  globalShortcut.unregisterAll();
  failed = [];
  if (suspended) return;
  for (const a of allAssignments()) {
    if (!registerOne(a.accel, a.target)) failed.push({ accel: a.accel, target: a.target, label: a.label });
  }
}

// Przypisanie nowego skrótu (accel = '' usuwa skrót).
// Zwraca { ok: true } albo { error: 'czytelny komunikat' }.
function assign(target, accel) {
  accel = String(accel || '').trim();
  // Koniec wpisywania – włączamy z powrotem pozostałe skróty, zanim sprawdzimy nowy
  if (suspended) resume();
  const setting = SETTING_SHORTCUTS[target.type];
  if (!setting && target.type !== 'sound') return { error: 'Nieznany rodzaj skrótu.' };
  if (target.type === 'sound' && !store.getSound(target.id)) return { error: 'Nie ma takiego dźwięku.' };
  const current = setting
    ? store.getSettings()[setting.key]
    : store.getSound(target.id).shortcut;

  // 1. Konflikt w KtosBoard: ten sam skrót ma już inny dźwięk
  if (accel) {
    const taken = allAssignments().find((a) => same(a.accel, accel) && !sameTarget(a.target, target));
    if (taken) return { error: `Skrót ${accel} jest już przypisany do ${taken.label}.` };
  }

  // 2. Zwalniamy stary skrót tego dźwięku
  if (current && globalShortcut.isRegistered(current)) globalShortcut.unregister(current);

  // 3. Próbujemy zarejestrować nowy. Jeśli się nie da – zajmuje go inny program.
  if (accel && !registerOne(accel, target)) {
    // Przywracamy poprzedni skrót, żeby nic nie zginęło
    if (current) registerOne(current, target);
    return {
      error: `Skrótu ${accel} używa już inny program (albo Windows). Wybierz inną kombinację.`
    };
  }

  // 4. Zapis
  if (setting) store.updateSettings({ [setting.key]: accel });
  else store.updateSound(target.id, { shortcut: accel });
  failed = failed.filter((f) => !sameTarget(f.target, target));
  return { ok: true };
}

// Na czas wpisywania skrótu wyłączamy wszystkie, inaczej naciśnięcie
// istniejącej kombinacji odpaliłoby dźwięk zamiast trafić do pola.
function suspend() {
  suspended = true;
  globalShortcut.unregisterAll();
}

function resume() {
  suspended = false;
  registerAll();
}

function getFailed() {
  return failed;
}

function init(triggerHandler) {
  onTrigger = triggerHandler;
  registerAll();
}

module.exports = { init, registerAll, assign, suspend, resume, getFailed };
