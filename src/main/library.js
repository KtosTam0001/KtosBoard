// library.js – operacje na plikach dźwięków: import, zmiana nazwy, usuwanie.
// Plik zawsze kopiujemy do własnego folderu „sounds”, więc biblioteka działa offline
// i nie psuje się, gdy przeniesiesz lub skasujesz oryginał.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const ALLOWED_EXT = ['.mp3', '.wav'];
const MAX_SIZE = 20 * 1024 * 1024;   // 20 MB – soundboard nie potrzebuje większych plików
const MAX_NAME = 80;

// „Odcisk palca” zawartości – ten sam plik zawsze da ten sam hash,
// dzięki temu wykrywamy duplikaty nawet przy innej nazwie pliku.
function hashBuffer(buffer) {
  return crypto.createHash('sha1').update(buffer).digest('hex');
}

// Porządkuje nazwę wpisaną przez użytkownika
function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

// Dodaje dźwięk z bufora (zawartości pliku). Wspólne dla plików z dysku
// i – w Etapie 3 – dla pobrań z myinstants.
// Zwraca { sound } albo { error: 'czytelny komunikat' }.
function addFromBuffer(buffer, { name, ext, sourceUrl = '' }) {
  ext = String(ext || '').toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) {
    return { error: `Nieobsługiwany format „${ext}”. Dozwolone: mp3, wav.` };
  }
  if (buffer.length === 0) return { error: 'Plik jest pusty.' };
  if (buffer.length > MAX_SIZE) return { error: 'Plik jest za duży (maks. 20 MB).' };

  const hash = hashBuffer(buffer);
  const existing = store.findSoundByHash(hash);
  if (existing) {
    return { error: `Ten dźwięk już jest w bibliotece jako „${existing.name}”.`, duplicate: true };
  }

  const id = crypto.randomUUID();
  const file = id + ext;           // nazwa na dysku = id, więc nigdy się nie powtórzy
  fs.writeFileSync(path.join(store.getSoundsDir(), file), buffer);

  const sound = store.addSound({
    id,
    name: cleanName(name) || 'Bez nazwy',
    file,
    volume: 1,          // głośność tego dźwięku 0..1
    shortcut: '',       // Etap 4
    sourceUrl,          // skąd pochodzi (myinstants), pusty dla własnych plików
    hash,
    addedAt: new Date().toISOString(),
    categoryId: null,   // na później: foldery
    favorite: false     // na później: ulubione
  });
  return { sound };
}

// Import listy plików wybranych w oknie „Otwórz”
function importFiles(filePaths) {
  const added = [];
  const failed = [];   // [{ name, error }]

  for (const filePath of filePaths) {
    const ext = path.extname(filePath);
    const name = path.basename(filePath, ext);
    // Format i rozmiar sprawdzamy PRZED wczytaniem – nie czytamy np. filmu 2 GB
    if (!ALLOWED_EXT.includes(ext.toLowerCase())) {
      failed.push({ name, error: `Nieobsługiwany format „${ext || 'bez rozszerzenia'}”. Dozwolone: mp3, wav.` });
      continue;
    }
    try {
      if (fs.statSync(filePath).size > MAX_SIZE) {
        failed.push({ name, error: 'Plik jest za duży (maks. 20 MB).' });
        continue;
      }
      const result = addFromBuffer(fs.readFileSync(filePath), { name, ext });
      if (result.error) failed.push({ name, error: result.error });
      else added.push(result.sound);
    } catch (err) {
      failed.push({ name, error: 'Nie udało się odczytać pliku: ' + err.message });
    }
  }
  return { added, failed };
}

function rename(id, name) {
  const clean = cleanName(name);
  if (!clean) return { error: 'Nazwa nie może być pusta.' };
  return { sound: store.updateSound(id, { name: clean }) };
}

function setVolume(id, volume) {
  const v = Math.min(1, Math.max(0, Number(volume) || 0));
  return { sound: store.updateSound(id, { volume: v }) };
}

function setFavorite(id, favorite) {
  return { sound: store.updateSound(id, { favorite: !!favorite }) };
}

// Usuwa dźwięk z biblioteki i jego plik z dysku
function remove(id) {
  const sound = store.removeSound(id);
  if (!sound) return { error: 'Nie ma takiego dźwięku.' };
  try {
    fs.unlinkSync(path.join(store.getSoundsDir(), sound.file));
  } catch (err) {
    // Plik mógł już nie istnieć – to nie problem, wpis i tak usunęliśmy
    console.warn('Nie usunięto pliku:', err.message);
  }
  return { ok: true };
}

// Pełna ścieżka do pliku dźwięku, ale tylko jeśli to naprawdę plik z naszego folderu
// (ochrona przed sztuczkami typu "../../Windows/...").
function resolveSoundFile(fileName) {
  const base = path.basename(fileName);
  if (base !== fileName) return null;
  if (!store.getSounds().some((s) => s.file === base)) return null;
  return path.join(store.getSoundsDir(), base);
}

module.exports = { addFromBuffer, importFiles, rename, setVolume, setFavorite, remove, resolveSoundFile };
