// tray.js – ikona w zasobniku systemowym (obok zegara) i jej menu.
// Zamknięcie okna (X) tylko je chowa – aplikacja działa dalej w tle, a skróty nadal działają.
// Pełne wyjście: menu ikony → „Zakończ”.

const path = require('path');
const { app, Tray, Menu, nativeImage } = require('electron');
const store = require('./store');
const autostart = require('./autostart');

let tray = null;
let mainWindow = null;
let isQuitting = false;     // true = naprawdę zamykamy, nie chowamy
let onStopAll = () => {};

// ===== Animacje otwierania i zamykania okna =====
// Okno płynnie się pojawia / znika (przezroczystość), a interfejs w tym czasie
// pokazuje animację z logo (intro.js). Przezroczystość obejmuje też widok myinstants.
let fadeTimer = null;
let closing = false;        // true = trwa animacja zamykania

// Płynna zmiana przezroczystości okna od „from” do „to” w ciągu „ms” milisekund
function fadeWindow(from, to, ms, done) {
  clearInterval(fadeTimer);
  const steps = 15;
  let i = 0;
  mainWindow.setOpacity(from);
  fadeTimer = setInterval(() => {
    i++;
    mainWindow.setOpacity(from + (to - from) * (i / steps));
    if (i >= steps) {
      clearInterval(fadeTimer);
      if (done) done();
    }
  }, ms / steps);
}

// Czy okno jest teraz widoczne na ekranie
function isOnScreen() {
  return mainWindow.isVisible() && !mainWindow.isMinimized();
}

// Animacja zamykania, a potem „after” (schowanie okna albo wyjście)
function animateOut(after) {
  if (closing) return;
  closing = true;
  mainWindow.webContents.send('window:closing');
  // Najpierw chwila na animację logo, potem okno znika
  setTimeout(() => {
    if (!closing) return;   // ktoś w międzyczasie otworzył okno z powrotem
    fadeWindow(1, 0, 220, () => {
      closing = false;
      after();
    });
  }, 230);
}

// Pokazanie okna (np. po kliknięciu ikony)
function showWindow() {
  if (!mainWindow) return;
  const wasOnScreen = isOnScreen() && !closing;
  closing = false;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!wasOnScreen) mainWindow.setOpacity(0);
  mainWindow.show();
  mainWindow.focus();
  if (!wasOnScreen) {
    mainWindow.webContents.send('window:opening');
    fadeWindow(0, 1, 200);
  }
}

// Menu budujemy od nowa, żeby „ptaszek” autostartu był aktualny
function buildMenu() {
  return Menu.buildFromTemplate([
    { label: 'Pokaż KtosBoard', click: showWindow },
    { label: 'Zatrzymaj wszystko', click: () => onStopAll() },
    { type: 'separator' },
    {
      label: 'Uruchamiaj z Windowsem',
      type: 'checkbox',
      checked: autostart.isEnabled(),
      click: (item) => {
        autostart.setEnabled(item.checked);
        refreshMenu();
        // Interfejs też musi wiedzieć (przełącznik w Ustawieniach)
        mainWindow.webContents.send('autostart:changed', autostart.isEnabled());
      }
    },
    { type: 'separator' },
    { label: 'Zakończ', click: quit }
  ]);
}

function refreshMenu() {
  if (tray) tray.setContextMenu(buildMenu());
}

// Pełne wyjście z aplikacji
function quit() {
  const exit = () => {
    isQuitting = true;
    app.quit();
  };
  // Okno widać – najpierw animacja pożegnania; schowane – wychodzimy od razu
  if (mainWindow && isOnScreen()) animateOut(exit);
  else exit();
}

function create(win, stopAllHandler) {
  mainWindow = win;
  onStopAll = stopAllHandler;

  const icon = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'tray.png'));
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('KtosBoard');
  refreshMenu();
  tray.on('click', showWindow);          // lewy przycisk = pokaż okno
  tray.on('double-click', showWindow);

  // Zamykanie okna (X): zamiast wyjść – chowamy do zasobnika
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    animateOut(() => {
      mainWindow.hide();
      mainWindow.setOpacity(1);
    });

    // Za pierwszym razem podpowiadamy, gdzie się schowała aplikacja
    if (!store.getSettings().trayHintShown) {
      tray.displayBalloon({
        title: 'KtosBoard działa w tle',
        content: 'Skróty nadal działają. Kliknij ikonę, żeby otworzyć okno, albo wybierz „Zakończ” z jej menu.',
        iconType: 'info'
      });
      store.updateSettings({ trayHintShown: true });
    }
  });

  // Wyjście innym sposobem (np. wylogowanie z Windowsa) – nie blokujemy
  app.on('before-quit', () => { isQuitting = true; });
}

// Dymek przy ikonie w zasobniku (np. „Nowa wersja pobrana”)
function notify(title, content) {
  if (tray) tray.displayBalloon({ title, content, iconType: 'info' });
}

module.exports = { create, showWindow, refreshMenu, notify };
