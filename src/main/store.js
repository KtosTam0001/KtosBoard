// store.js – zapis i odczyt danych aplikacji (biblioteka, skróty, ustawienia)
// Wszystko trzymamy w jednym pliku JSON w folderze app.getPath('userData').
// Pobrane dźwięki trafiają do podfolderu "sounds" obok tego pliku.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

// Domyślny wygląd danych. Pola "categories" i "favorite"/"categoryId" w dźwiękach
// zostawiamy na później (foldery, ulubione), żeby nie trzeba było zmieniać formatu.
const DEFAULT_DATA = {
  version: 1,
  settings: {
    outputMeId: 'default',     // id urządzenia „Wyjście dla mnie”
    outputMeLabel: '',         // nazwa urządzenia (zapasowo, gdyby id się zmieniło)
    outputDiscordId: '',       // id urządzenia „Wyjście dla Discorda” (puste = wyłączone)
    outputDiscordLabel: '',
    globalVolume: 0.8,         // głośność globalna 0..1
    monitor: true,             // „Odsłuch”: czy dźwięki grają też u mnie
    overlap: false,            // czy ten sam dźwięk może grać kilka razy naraz
    micPassthrough: true,      // czy przekazywać mikrofon do wyjścia dla Discorda
    micInputId: 'default',     // id mikrofonu
    micInputLabel: '',         // nazwa mikrofonu (zapasowo, gdyby id się zmieniło)
    micVolume: 1,              // głośność mikrofonu 0..2 (1 = bez zmian)
    micNoiseSuppression: true, // usuwanie szumu z mikrofonu
    micEchoCancellation: true, // usuwanie echa z mikrofonu
    micToggleShortcut: '',     // globalny skrót: wycisz / włącz mikrofon
    pressAgainStops: false,    // ponowne naciśnięcie grającego dźwięku = stop
    discordLimiter: true,      // ogranicznik głośności dźwięków wysyłanych do Discorda
    vbcableSkip: false,        // „Pomiń” w oknie instalacji VB-Cable – nie pytaj przy starcie
    vbcableAwaitingRestart: false, // VB-Cable zainstalowany, ale Windows zobaczy go po restarcie
    stopAllShortcut: '',       // Etap 4
    autostart: false,          // uruchamianie z Windowsem
    trayHintShown: false       // czy pokazano już dymek „działa w tle”
  },
  sounds: [],                  // Etap 2: { id, name, file, volume, shortcut, sourceUrl, ... }
  categories: []               // na później
};

let data = null;               // dane trzymane w pamięci
let dataFile = '';             // pełna ścieżka do pliku JSON

// Ścieżki do folderów – liczymy je dopiero po starcie aplikacji
function getDataDir() {
  return app.getPath('userData');
}
function getSoundsDir() {
  return path.join(getDataDir(), 'sounds');
}

// Wczytanie danych z dysku (albo utworzenie domyślnych)
function load() {
  dataFile = path.join(getDataDir(), 'ktosboard-data.json');
  fs.mkdirSync(getSoundsDir(), { recursive: true });

  if (!fs.existsSync(dataFile)) {
    data = structuredClone(DEFAULT_DATA);
    save();
    return data;
  }

  try {
    const loaded = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    // Łączymy z domyślnymi, żeby nowe pola z kolejnych wersji też istniały
    data = {
      ...structuredClone(DEFAULT_DATA),
      ...loaded,
      settings: { ...DEFAULT_DATA.settings, ...(loaded.settings || {}) }
    };
    // Jednorazowo przy aktualizacji ze starszej wersji: przekazywanie mikrofonu jest
    // teraz domyślnie włączone. Pliku bez pola „micNoiseSuppression” (nowe w tej wersji)
    // nikt jeszcze nie zapisał nowym KtosBoardem – tam mikrofon włączamy.
    const old = loaded.settings || {};
    if (!('micNoiseSuppression' in old)) data.settings.micPassthrough = true;
  } catch (err) {
    // Plik uszkodzony – robimy kopię zapasową i zaczynamy od zera zamiast crashować
    const backup = dataFile + '.broken-' + Date.now();
    fs.copyFileSync(dataFile, backup);
    console.error('Uszkodzony plik danych, kopia w:', backup, err);
    data = structuredClone(DEFAULT_DATA);
    save();
  }
  return data;
}

// Zapis na dysk: najpierw do pliku tymczasowego, potem podmiana.
// Dzięki temu przerwany zapis nie zniszczy danych.
function save() {
  const tmp = dataFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, dataFile);
}

function getSettings() {
  return data.settings;
}

// Zmiana tylko wybranych ustawień, np. { globalVolume: 0.5 }
function updateSettings(changes) {
  data.settings = { ...data.settings, ...changes };
  save();
  return data.settings;
}

// ---- Dźwięki ----
// Jeden dźwięk wygląda tak:
// { id, name, file, volume, shortcut, sourceUrl, hash, addedAt, categoryId, favorite }

function getSounds() {
  return data.sounds;
}

function getSound(id) {
  return data.sounds.find((s) => s.id === id) || null;
}

// Szukanie duplikatu po „odcisku palca” zawartości pliku
function findSoundByHash(hash) {
  return data.sounds.find((s) => s.hash === hash) || null;
}

function addSound(sound) {
  data.sounds.push(sound);
  save();
  return sound;
}

// Zmiana wybranych pól dźwięku, np. { name: 'Nowa nazwa' }
function updateSound(id, changes) {
  const sound = getSound(id);
  if (!sound) return null;
  Object.assign(sound, changes);
  save();
  return sound;
}

function removeSound(id) {
  const sound = getSound(id);
  data.sounds = data.sounds.filter((s) => s.id !== id);
  save();
  return sound;
}

module.exports = {
  load, save, getSettings, updateSettings, getDataDir, getSoundsDir,
  getSounds, getSound, findSoundByHash, addSound, updateSound, removeSound
};
