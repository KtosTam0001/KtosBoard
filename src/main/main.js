// main.js – proces główny Electrona.
// Tworzy okno, ustawia zabezpieczenia i obsługuje komunikację (IPC) z interfejsem.

const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, ipcMain, session, shell, protocol, net, dialog, globalShortcut } = require('electron');
const store = require('./store');
const library = require('./library');
const browser = require('./browser');
const shortcuts = require('./shortcuts');
const tray = require('./tray');
const autostart = require('./autostart');
const updater = require('./updater');
const vbcable = require('./vbcable');

// Identyfikator aplikacji w Windowsie (ten sam co appId w package.json) –
// potrzebny, żeby powiadomienia i skróty w menu Start należały do KtosBoard
app.setAppUserModelId('com.ktosboard.app');

// Tylko jedna kopia aplikacji naraz (dwie walczyłyby o te same skróty).
// Gdy ktoś uruchomi KtosBoard drugi raz – pokazujemy okno pierwszej kopii.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => tray.showWindow());

// Własny adres dla plików dźwięków: ktos-sound://sound/<nazwa-pliku>
// Dzięki temu interfejs nie ma dostępu do całego dysku, tylko do folderu „sounds”.
// Musi być zarejestrowany PRZED startem aplikacji.
protocol.registerSchemesAsPrivileged([
  { scheme: 'ktos-sound', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }
]);

let mainWindow = null;

// Adresy, które wolno otworzyć w zwykłej przeglądarce systemowej (np. instrukcja VB-Cable).
// Celowo krótka lista – interfejs nie może otwierać dowolnych linków.
// ms-settings:sound = Ustawienia Windows → System → Dźwięk
const ALLOWED_EXTERNAL = ['https://vb-audio.com/Cable/', 'ms-settings:sound'];

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 750,
    minWidth: 760,
    minHeight: 500,
    title: 'KtosBoard',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    backgroundColor: '#16161d',
    show: false,   // pokażemy, gdy będzie gotowe (albo wcale – przy autostarcie)
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,   // interfejs nie ma dostępu do Node.js
      nodeIntegration: false,
      sandbox: true,
      // Bez tego Chromium „usypia” zminimalizowane okno, a dźwięki ze skrótów
      // mogłyby startować z opóźnieniem.
      backgroundThrottling: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Okno główne nie może przejść na inną stronę ani otwierać nowych okien
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Widok ze stroną myinstants (na początku ukryty)
  browser.create(mainWindow);

  // Przy autostarcie z Windowsem okno zostaje schowane w zasobniku
  mainWindow.once('ready-to-show', () => {
    if (!autostart.startedHidden()) tray.showWindow();   // z animacją otwierania
  });

  // Ikona w zasobniku; „Zatrzymaj wszystko” z menu działa jak skrót
  tray.create(mainWindow, () => mainWindow.webContents.send('shortcut:triggered', { type: 'stopAll' }));
}

// Pozwolenia: interfejs potrzebuje listy urządzeń audio z nazwami
// ('media') i wyboru wyjścia dźwięku ('speaker-selection').
// Dajemy je tylko naszemu oknu (pliki lokalne file://), nikomu innemu.
function setupPermissions() {
  const allowed = ['media', 'speaker-selection'];
  const isOurPage = (url) => typeof url === 'string' && url.startsWith('file://');

  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => {
    return allowed.includes(permission) && isOurPage(wc ? wc.getURL() : origin);
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(allowed.includes(permission) && isOurPage(wc.getURL()));
  });
}

// Kanały IPC – jedyne „drzwi” między interfejsem a procesem głównym
function setupIpc() {
  ipcMain.handle('settings:get', () => store.getSettings());

  ipcMain.handle('settings:update', (event, changes) => {
    // Przyjmujemy tylko znane klucze, żeby interfejs nie wpisał śmieci do pliku.
    // Skrót „Zatrzymaj wszystko” zmienia się tylko przez shortcuts:assign (sprawdza konflikty).
    // Autostart zmienia się tylko przez autostart:set (musi też zmienić rejestr Windowsa).
    const protectedKeys = ['stopAllShortcut', 'micToggleShortcut', 'autostart', 'trayHintShown'];
    const allowedKeys = Object.keys(store.getSettings()).filter((k) => !protectedKeys.includes(k));
    const clean = {};
    for (const key of Object.keys(changes || {})) {
      if (allowedKeys.includes(key)) clean[key] = changes[key];
    }
    return store.updateSettings(clean);
  });

  ipcMain.handle('shell:open-external', (event, url) => {
    if (ALLOWED_EXTERNAL.includes(url)) shell.openExternal(url);
  });

  // ---- Biblioteka dźwięków ----
  ipcMain.handle('library:list', () => store.getSounds());

  // Okno „Otwórz” z wyborem plików mp3/wav, potem import
  ipcMain.handle('library:add-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Dodaj dźwięki do KtosBoard',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Dźwięki', extensions: ['mp3', 'wav'] }]
    });
    if (result.canceled) return { added: [], failed: [] };
    return library.importFiles(result.filePaths);
  });

  ipcMain.handle('library:rename', (event, id, name) => library.rename(id, name));
  ipcMain.handle('library:set-volume', (event, id, volume) => library.setVolume(id, volume));
  ipcMain.handle('library:set-favorite', (event, id, favorite) => library.setFavorite(id, favorite));

  // Pliki przeciągnięte do okna (lista ścieżek)
  ipcMain.handle('library:import-paths', (event, paths) => {
    if (!Array.isArray(paths)) return { added: [], failed: [] };
    return library.importFiles(paths.filter((p) => typeof p === 'string' && p).slice(0, 200));
  });

  // Instalacja VB-Cable (pobranie z vb-audio.com i uruchomienie instalatora)
  ipcMain.handle('vbcable:install', (event) => {
    return vbcable.install((progress) => event.sender.send('vbcable:progress', progress));
  });

  // Wersja aplikacji (pokazywana w Ustawieniach)
  ipcMain.handle('app:version', () => app.getVersion());
  // Otwiera folder z danymi w Eksploratorze (dźwięki + plik JSON)
  ipcMain.handle('app:open-data-folder', () => shell.openPath(store.getDataDir()));
  ipcMain.handle('library:remove', (event, id) => {
    const result = library.remove(id);
    shortcuts.registerAll();   // zwalniamy skrót usuniętego dźwięku
    return result;
  });

  // ---- Aktualizacje ----
  ipcMain.handle('update:get', () => updater.getState());
  ipcMain.handle('update:check', () => updater.check());
  ipcMain.on('update:install', () => updater.installNow());

  // ---- Autostart ----
  ipcMain.handle('autostart:get', () => autostart.isEnabled());
  ipcMain.handle('autostart:set', (event, enabled) => {
    const result = autostart.setEnabled(!!enabled);
    tray.refreshMenu();   // „ptaszek” w menu ikony
    return result;
  });

  // ---- Globalne skróty ----
  ipcMain.handle('shortcuts:assign', (event, target, accel) => shortcuts.assign(target, accel));
  ipcMain.handle('shortcuts:failed', () => shortcuts.getFailed());
  ipcMain.on('shortcuts:suspend', () => shortcuts.suspend());
  ipcMain.on('shortcuts:resume', () => shortcuts.resume());

  // ---- Wbudowana przeglądarka myinstants ----
  ipcMain.on('browser:set-visible', (event, visible) => browser.setVisible(!!visible));
  ipcMain.on('browser:set-bounds', (event, rect) => browser.setBounds(rect));
  ipcMain.on('browser:navigate', (event, action) => browser.navigate(action));
  ipcMain.handle('browser:accept', (event, id, name) => browser.acceptOffer(id, name));
  ipcMain.on('browser:reject', () => browser.rejectOffer());
}

// Obsługa adresów ktos-sound://sound/<plik> – zwraca plik z folderu „sounds”
function setupSoundProtocol() {
  protocol.handle('ktos-sound', async (request) => {
    const fileName = decodeURIComponent(new URL(request.url).pathname.slice(1));
    const fullPath = library.resolveSoundFile(fileName);
    if (!fullPath) return new Response('Nie znaleziono', { status: 404 });
    // Przekazujemy dalej nagłówki (np. Range), żeby odtwarzacz mógł przewijać plik
    const res = await net.fetch(pathToFileURL(fullPath).toString(), { headers: request.headers });
    // Zgoda CORS: bez niej Web Audio (ogranicznik głośności) dostałby z pliku samą ciszę
    const headers = new Headers(res.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  });
}

app.whenReady().then(() => {
  store.load();
  setupSoundProtocol();
  setupPermissions();
  setupIpc();
  createMainWindow();

  // Naciśnięcie skrótu → wiadomość do interfejsu, który odtwarza dźwięk
  // (odtwarzanie żyje w oknie, bo tam są wybrane wyjścia audio)
  shortcuts.init((target) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('shortcut:triggered', target);
  });

  // Sprawdzanie aktualizacji w tle (stan trafia do karty „Aktualizacje” w Ustawieniach)
  updater.init(
    (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:status', state); },
    (title, content) => tray.notify(title, content)
  );
});

// Przy wyjściu zwalniamy skróty, żeby inne programy mogły ich używać
app.on('will-quit', () => globalShortcut.unregisterAll());

// Okno zamyka się naprawdę tylko przy „Zakończ” (patrz tray.js) – wtedy kończymy aplikację
app.on('window-all-closed', () => app.quit());
