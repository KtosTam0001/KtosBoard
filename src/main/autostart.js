// autostart.js – uruchamianie KtosBoard razem z Windowsem.
// Windows trzyma tę informację w rejestrze (klucz „Run” użytkownika). Electron robi to za nas.
// Aplikacja startuje wtedy z parametrem --hidden, czyli od razu w zasobniku.

const path = require('path');
const { app } = require('electron');
const store = require('./store');

const NAME = 'KtosBoard';
const HIDDEN_ARG = '--hidden';

// Polecenie startowe. W trybie deweloperskim (npm start) uruchamiany jest electron.exe,
// więc trzeba mu podać folder projektu. Po spakowaniu do .exe wystarczy sam parametr.
function launchOptions() {
  const args = app.isPackaged ? [HIDDEN_ARG] : [path.resolve(app.getAppPath()), HIDDEN_ARG];
  return { path: process.execPath, args, name: NAME };
}

// Czy autostart jest naprawdę włączony w Windowsie.
// Uwaga: na Windowsie pole openAtLogin nie widzi wpisu o własnej nazwie ("KtosBoard"),
// dlatego szukamy go na liście launchItems. "enabled" = false oznacza, że ktoś
// wyłączył go w Menedżerze zadań → Aplikacje autostartu.
function isEnabled() {
  const settings = app.getLoginItemSettings(launchOptions());
  if (!settings.launchItems) return settings.openAtLogin;
  return settings.launchItems.some((item) => item.name === NAME && item.enabled);
}

function setEnabled(enabled) {
  app.setLoginItemSettings({ ...launchOptions(), openAtLogin: !!enabled });
  store.updateSettings({ autostart: isEnabled() });
  return isEnabled();
}

// Czy aplikacja została uruchomiona przez autostart (ma startować ukryta)
function startedHidden() {
  return process.argv.includes(HIDDEN_ARG);
}

module.exports = { isEnabled, setEnabled, startedHidden };
