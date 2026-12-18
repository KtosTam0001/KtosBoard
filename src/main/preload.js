// preload.js – bezpieczny „most” między interfejsem a procesem głównym.
// Interfejs widzi tylko obiekt window.ktos z poniższymi funkcjami, nic więcej.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('ktos', {
  // Ustawienia
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (changes) => ipcRenderer.invoke('settings:update', changes),
  getVersion: () => ipcRenderer.invoke('app:version'),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),

  // Aktualizacje
  getUpdateState: () => ipcRenderer.invoke('update:get'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdateStatus: (fn) => ipcRenderer.on('update:status', (e, state) => fn(state)),

  // Biblioteka dźwięków
  listSounds: () => ipcRenderer.invoke('library:list'),
  addSoundFiles: () => ipcRenderer.invoke('library:add-files'),
  renameSound: (id, name) => ipcRenderer.invoke('library:rename', id, name),
  setSoundVolume: (id, volume) => ipcRenderer.invoke('library:set-volume', id, volume),
  removeSound: (id) => ipcRenderer.invoke('library:remove', id),
  setSoundFavorite: (id, favorite) => ipcRenderer.invoke('library:set-favorite', id, favorite),
  // Przeciągnięte pliki: zamieniamy obiekty File na ścieżki i wysyłamy do importu
  importDroppedFiles: (files) =>
    ipcRenderer.invoke('library:import-paths', [...files].map((f) => webUtils.getPathForFile(f))),

  // Autostart z Windowsem
  getAutostart: () => ipcRenderer.invoke('autostart:get'),
  setAutostart: (enabled) => ipcRenderer.invoke('autostart:set', enabled),
  onAutostartChanged: (fn) => ipcRenderer.on('autostart:changed', (e, enabled) => fn(enabled)),

  // Globalne skróty. target = { type: 'sound', id } albo { type: 'stopAll' }
  assignShortcut: (target, accel) => ipcRenderer.invoke('shortcuts:assign', target, accel),
  getFailedShortcuts: () => ipcRenderer.invoke('shortcuts:failed'),
  suspendShortcuts: () => ipcRenderer.send('shortcuts:suspend'),
  resumeShortcuts: () => ipcRenderer.send('shortcuts:resume'),
  onShortcut: (fn) => ipcRenderer.on('shortcut:triggered', (e, target) => fn(target)),

  // Wbudowana przeglądarka myinstants
  browserSetVisible: (visible) => ipcRenderer.send('browser:set-visible', visible),
  browserSetBounds: (rect) => ipcRenderer.send('browser:set-bounds', rect),
  browserNavigate: (action) => ipcRenderer.send('browser:navigate', action),
  acceptOffer: (id, name) => ipcRenderer.invoke('browser:accept', id, name),
  rejectOffer: () => ipcRenderer.send('browser:reject'),

  // Zdarzenia z przeglądarki. Przekazujemy tylko dane, bez obiektu „event”.
  onBrowserState: (fn) => ipcRenderer.on('browser:state', (e, data) => fn(data)),
  onBrowserOffer: (fn) => ipcRenderer.on('browser:offer', (e, data) => fn(data)),
  onBrowserMessage: (fn) => ipcRenderer.on('browser:message', (e, data) => fn(data)),
  onBrowserError: (fn) => ipcRenderer.on('browser:error', (e, data) => fn(data)),

  // Instalacja VB-Cable. Postęp: { step: 'download'|'extract'|'verify'|'run', percent }
  installVbCable: () => ipcRenderer.invoke('vbcable:install'),
  onVbCableProgress: (fn) => ipcRenderer.on('vbcable:progress', (e, data) => fn(data)),

  // Animacje okna: proces główny mówi, kiedy okno się otwiera / zamyka
  onWindowOpening: (fn) => ipcRenderer.on('window:opening', () => fn()),
  onWindowClosing: (fn) => ipcRenderer.on('window:closing', () => fn()),

  // Otwarcie strony w zwykłej przeglądarce (tylko z listy dozwolonych w main.js)
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url)
});
