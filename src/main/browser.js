// browser.js – wbudowana przeglądarka z myinstants.com (WebContentsView).
// Działa we własnej, oddzielnej sesji, więc strona nie ma dostępu do danych aplikacji.
// Przechwytuje kliknięcia „Download MP3” (zdarzenie will-download) i proponuje
// dodanie dźwięku do biblioteki.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebContentsView, session } = require('electron');
const store = require('./store');
const library = require('./library');

// Strona główna sama przekierowuje na listę dla Twojego kraju (np. /en/index/pl/).
// Uwaga: adresy z /pl/ na początku NIE istnieją (404) – strona ma tylko wersję /en/.
const HOME_URL = 'https://www.myinstants.com/';
const PARTITION = 'persist:myinstants';   // osobne ciasteczka i pamięć podręczna
const DOWNLOAD_TIMEOUT = 20000;           // 20 s na pobranie pliku

let view = null;         // WebContentsView ze stroną
let mainWindow = null;
let blocked = [];        // domeny z blocklist.txt
let pending = null;      // dźwięk czekający na decyzję „Dodaj / Pomiń”

// Wysłanie wiadomości do interfejsu (okna głównego)
function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// Czy adres należy do myinstants.com (lub jego subdomeny)?
function isMyinstants(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'myinstants.com' || host.endsWith('.myinstants.com');
  } catch {
    return false;
  }
}

// ---- Blokowanie reklam ----

// Lista leży w folderze z danymi (Ustawienia → „Otwórz folder z danymi”), żeby dało się ją
// edytować także w spakowanej aplikacji. Przy pierwszym starcie kopiujemy tam listę domyślną.
function loadBlocklist() {
  const file = path.join(store.getDataDir(), 'blocklist.txt');
  try {
    if (!fs.existsSync(file)) fs.copyFileSync(path.join(__dirname, 'blocklist.txt'), file);
  } catch (err) {
    console.error('Nie udało się skopiować blocklist.txt:', err.message);
  }
  try {
    blocked = fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line && !line.startsWith('#'));
  } catch (err) {
    console.error('Nie udało się wczytać blocklist.txt:', err.message);
    blocked = [];
  }
}

function isBlocked(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return blocked.some((d) => host === d || host.endsWith('.' + d));
}

// ---- Ustawienia sesji przeglądarki ----

function setupSession() {
  const ses = session.fromPartition(PARTITION);

  // Usuwamy „Electron/…” z nazwy przeglądarki – niektóre zabezpieczenia
  // (np. Cloudflare) traktują nietypowe przeglądarki podejrzliwie.
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|ktosboard)\/\S+/gi, ''));

  // Blokowanie żądań do domen z listy
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    callback({ cancel: isBlocked(details.url) });
  });

  // Strona nie dostaje żadnych pozwoleń (powiadomienia, kamera, lokalizacja…)
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  // Kliknięcie „Download MP3”: zatrzymujemy zwykłe pobieranie
  // i pytamy użytkownika, czy dodać dźwięk do KtosBoard.
  ses.on('will-download', (event, item, wc) => {
    event.preventDefault();
    offerDownload(item.getURL(), item.getFilename(), wc);
  });

  return ses;
}

// ---- Propozycja dodania dźwięku ----

async function offerDownload(url, fileName, wc) {
  const ext = path.extname(new URL(url).pathname).toLowerCase();
  if (!isMyinstants(url) || !['.mp3', '.wav'].includes(ext)) {
    send('browser:message', { text: 'Ten plik nie wygląda na dźwięk z myinstants – pominięto.', type: 'error' });
    return;
  }

  // Ten sam adres już jest w bibliotece? Mówimy od razu, bez pobierania.
  const existing = store.getSounds().find((s) => s.sourceUrl === url);
  if (existing) {
    send('browser:message', { text: `Ten dźwięk już jest w bibliotece jako „${existing.name}”.`, type: 'info' });
    return;
  }

  // Nazwa: tytuł dźwięku z nagłówka strony, a jeśli go nie ma – nazwa pliku
  let name = path.basename(fileName || '', ext);
  try {
    const title = await wc.executeJavaScript(
      "(document.querySelector('#instant-page-title, h1') || {}).textContent || ''", false);
    if (title.trim()) name = title.trim();
  } catch {
    // brak tytułu – zostaje nazwa pliku
  }

  pending = { id: crypto.randomUUID(), url, name, ext };
  send('browser:offer', { id: pending.id, name: pending.name });
}

// Użytkownik kliknął „Dodaj” – pobieramy plik i zapisujemy w bibliotece
async function acceptOffer(id, name) {
  if (!pending || pending.id !== id) return { error: 'Ta propozycja jest już nieaktualna.' };
  const offer = pending;
  pending = null;

  let buffer;
  try {
    // Pobieramy przez sesję myinstants (te same ciasteczka co strona)
    const response = await session.fromPartition(PARTITION).fetch(offer.url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT)
    });
    if (!response.ok) {
      return { error: `Serwer odmówił pobrania (kod ${response.status}). Spróbuj ponownie później.` };
    }
    const type = response.headers.get('content-type') || '';
    if (!type.startsWith('audio/') && !type.includes('octet-stream')) {
      return { error: 'Serwer zwrócił coś innego niż plik dźwiękowy – nie dodano.' };
    }
    buffer = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (err.name === 'TimeoutError') return { error: 'Pobieranie trwało za długo. Sprawdź internet i spróbuj ponownie.' };
    return { error: 'Nie udało się pobrać pliku. Sprawdź połączenie z internetem.' };
  }

  return library.addFromBuffer(buffer, {
    name: name || offer.name,
    ext: offer.ext,
    sourceUrl: offer.url
  });
}

function rejectOffer() {
  pending = null;
}

// ---- Widok przeglądarki ----

// Aktualny stan (do przycisków wstecz/dalej i paska adresu)
function sendState() {
  if (!view) return;
  const wc = view.webContents;
  send('browser:state', {
    url: wc.getURL(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading()
  });
}

function create(win) {
  mainWindow = win;
  loadBlocklist();
  setupSession();

  view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  view.setVisible(false);
  mainWindow.contentView.addChildView(view);

  const wc = view.webContents;

  // Wolno chodzić tylko po myinstants.com
  wc.on('will-navigate', (event, url) => {
    if (!isMyinstants(url)) {
      event.preventDefault();
      send('browser:message', { text: 'Zablokowano przejście na stronę spoza myinstants.com.', type: 'info' });
    }
  });
  // Nowe okna (np. kliknięcie z Ctrl) otwieramy w tym samym widoku
  wc.setWindowOpenHandler(({ url }) => {
    if (isMyinstants(url)) wc.loadURL(url);
    return { action: 'deny' };
  });

  // Błędy ładowania strony, np. brak internetu
  wc.on('did-fail-load', (event, code, description, url, isMainFrame) => {
    // -3 = przerwane (np. kliknięto inny link) – to nie jest błąd
    if (!isMainFrame || code === -3) return;
    const offline = [-106, -105, -109, -118, -130, -21].includes(code);
    send('browser:error', {
      text: offline
        ? 'Brak połączenia z myinstants.com. Sprawdź internet i kliknij „Spróbuj ponownie”.'
        : `Nie udało się wczytać strony (${description}).`
    });
  });

  for (const e of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page']) {
    wc.on(e, sendState);
  }
}

let loadedOnce = false;

// Pokazanie/ukrycie widoku (interfejs przełącza zakładki)
function setVisible(visible) {
  if (!view) return;
  view.setVisible(visible);
  // Stronę wczytujemy dopiero przy pierwszym otwarciu zakładki
  if (visible && !loadedOnce) {
    loadedOnce = true;
    view.webContents.loadURL(HOME_URL);
  }
}

// Interfejs podaje, gdzie w oknie ma być strona (prostokąt w pikselach)
function setBounds(rect) {
  if (!view) return;
  view.setBounds({
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height))
  });
}

// Przyciski nawigacji
function navigate(action) {
  if (!view) return;
  const wc = view.webContents;
  if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  if (action === 'reload') wc.getURL() ? wc.reload() : wc.loadURL(HOME_URL);
  if (action === 'home') wc.loadURL(HOME_URL);
}

module.exports = { create, setVisible, setBounds, navigate, acceptOffer, rejectOffer };
