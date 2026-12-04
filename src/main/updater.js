// updater.js – automatyczne aktualizacje przez GitHub Releases (biblioteka electron-updater).
//
// Jak to działa:
//  1. Przy wydaniu nowej wersji wgrywasz ręcznie na GitHuba (zakładka Releases)
//     instalator i mały plik latest.yml z numerem wersji – patrz WYDAWANIE.md.
//  2. Zainstalowana aplikacja przy starcie (i co 6 godzin) czyta latest.yml.
//  3. Jeśli jest nowsza wersja – pobiera ją w tle i instaluje przy zamknięciu aplikacji
//     (albo od razu, gdy klikniesz „Uruchom ponownie i zainstaluj”).
// Biblioteka dźwięków leży w %APPDATA%\KtosBoard, więc aktualizacja jej nie rusza.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

const CHECK_EVERY = 6 * 60 * 60 * 1000;   // co 6 godzin

let send = () => {};        // wysyłanie stanu do interfejsu (ustawia main.js)
let notify = () => {};      // dymek przy ikonie w zasobniku
let state = { state: 'idle' };

function setState(newState) {
  state = newState;
  send(state);
}

// Czy przy budowaniu wpisano prawdziwy login GitHuba (a nie przykładowy).
// Uwaga: NIE czytamy tego z package.json – electron-builder usuwa z niego sekcję "build"
// w spakowanej aplikacji. Zamiast tego czytamy plik app-update.yml, który electron-builder
// tworzy obok aplikacji (resources\app-update.yml) i z którego korzysta electron-updater.
function isConfigured() {
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const owner = (yml.match(/^owner:\s*(.+)$/m) || [])[1];
    return !!owner && owner.trim() !== 'TWOJ-LOGIN-GITHUB';
  } catch {
    return false;   // brak pliku = aplikacja zbudowana bez konfiguracji aktualizacji
  }
}

async function check() {
  // Przy „npm start” nie ma czego aktualizować – to kod prosto z folderu projektu
  if (!app.isPackaged) return setState({ state: 'dev' });
  if (!isConfigured()) return setState({ state: 'not-configured' });
  if (state.state === 'downloading' || state.state === 'downloaded') return state;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // błąd i tak przyjdzie zdarzeniem 'error'
  }
  return state;
}

function init(sendFn, notifyFn) {
  send = sendFn;
  notify = notifyFn;

  autoUpdater.autoDownload = true;           // pobieraj od razu, w tle
  autoUpdater.autoInstallOnAppQuit = true;   // instaluj przy wyjściu z aplikacji

  autoUpdater.on('checking-for-update', () => setState({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => setState({ state: 'latest' }));
  autoUpdater.on('update-available', (info) => setState({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => setState({ ...state, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    setState({ state: 'downloaded', version: info.version });
    notify('Nowa wersja KtosBoard', `Wersja ${info.version} zainstaluje się przy następnym uruchomieniu.`);
  });
  autoUpdater.on('error', (err) => {
    // Typowe przyczyny: brak internetu, repozytorium prywatne albo jeszcze bez wydań
    console.error('Aktualizacje:', err && err.message);
    setState({ state: 'error', message: 'Nie udało się sprawdzić aktualizacji (brak internetu albo błąd GitHuba).' });
  });

  // Pierwsze sprawdzenie chwilę po starcie, żeby nie spowalniać uruchamiania
  setTimeout(check, 10 * 1000);
  setInterval(check, CHECK_EVERY);
}

// „Uruchom ponownie i zainstaluj” – zamyka aplikację, instaluje i uruchamia nową wersję
function installNow() {
  if (state.state !== 'downloaded') return;
  // isSilent = true (bez okienek instalatora), isForceRunAfter = true (uruchom po instalacji)
  autoUpdater.quitAndInstall(true, true);
}

function getState() {
  return state;
}

module.exports = { init, check, installNow, getState };
