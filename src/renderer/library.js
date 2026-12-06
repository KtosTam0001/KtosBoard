// library.js – widok „Biblioteka”: kafelki dźwięków, odtwarzanie, wyszukiwanie, ulubione,
// głośność, przeciąganie plików, a także dolny pasek odtwarzania.

// Porównywanie tekstu bez wielkości liter i polskich znaków („Żółw” = „zolw”)
function normalize(text) {
  return String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
}

// Stały kolor dla dźwięku: liczymy prosty „hash” z id i zamieniamy na odcień 0..359
function hueFor(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

const Library = {
  sounds: [],       // lista dźwięków z pliku JSON
  filter: 'all',    // 'all' albo 'fav'
  query: '',        // tekst z wyszukiwarki
  failedIds: new Set(),
  progressLoop: null,

  el: {
    grid: document.getElementById('sound-grid'),
    empty: document.getElementById('library-empty'),
    noResults: document.getElementById('no-results'),
    noResultsText: document.getElementById('no-results-text'),
    search: document.getElementById('search'),
    countAll: document.getElementById('count-all'),
    countFav: document.getElementById('count-fav'),
    dropOverlay: document.getElementById('drop-overlay'),
    globalVolume: document.getElementById('global-volume'),
    globalVolumeValue: document.getElementById('global-volume-value'),
    monitor: document.getElementById('monitor-toggle'),
    nowPlaying: document.getElementById('now-playing')
  },

  async init() {
    const s = await window.ktos.getSettings();

    // --- Pasek narzędzi ---
    document.getElementById('add-files').addEventListener('click', () => this.addFiles());
    document.getElementById('empty-add').addEventListener('click', () => this.addFiles());
    document.getElementById('empty-browse').addEventListener('click', () => showView('myinstants'));

    this.el.search.addEventListener('input', () => {
      this.query = this.el.search.value;
      this.render();
    });
    this.el.search.addEventListener('keydown', (e) => {
      // Esc w wyszukiwarce czyści ją (zamiast zatrzymywać dźwięki)
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.el.search.value = '';
        this.query = '';
        this.render();
        this.el.search.blur();
      }
      // Enter gra pierwszy znaleziony dźwięk
      if (e.key === 'Enter') {
        const first = this.visibleSounds()[0];
        if (first) this.play(first);
      }
    });

    document.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.filter = chip.dataset.filter;
        document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
        this.render();
      });
    });

    // --- Dolny pasek: stop, głośność, odsłuch ---
    document.getElementById('stop-all').addEventListener('click', () => AudioEngine.stopAll());

    // Głośność globalna: 'input' = w trakcie przesuwania, 'change' = po puszczeniu (zapis)
    this.el.globalVolume.value = Math.round(s.globalVolume * 100);
    this.showGlobalVolume();
    this.el.globalVolume.addEventListener('input', () => {
      AudioEngine.setGlobalVolume(this.el.globalVolume.value / 100);
      this.showGlobalVolume();
    });
    this.el.globalVolume.addEventListener('change', () => {
      window.ktos.updateSettings({ globalVolume: this.el.globalVolume.value / 100 });
    });

    // Odsłuch (czy dźwięki grają też u mnie)
    AudioEngine.setMonitor(s.monitor);
    this.showMonitor();
    this.el.monitor.addEventListener('click', () => {
      AudioEngine.setMonitor(!AudioEngine.monitor);
      this.showMonitor();
      window.ktos.updateSettings({ monitor: AudioEngine.monitor });
      showToast(AudioEngine.monitor ? 'Odsłuch włączony – słyszysz dźwięki.' : 'Odsłuch wyłączony – dźwięki słyszy tylko Discord.', 'info');
    });

    // Skrót do „Zatrzymaj wszystko” – pole obok przycisku
    this.stopField = ShortcutField.create(s.stopAllShortcut, { type: 'stopAll' }, null, '⌨ Ustaw skrót');
    this.stopField.id = 'stop-all-shortcut';
    document.getElementById('stop-all-shortcut-slot').replaceWith(this.stopField);

    // Globalny skrót naciśnięty (także gdy okno jest schowane)
    window.ktos.onShortcut((target) => {
      if (target.type === 'stopAll') AudioEngine.stopAll();
      if (target.type === 'sound') this.playById(target.id);
      if (target.type === 'micToggle') Settings.toggleMicMute();
    });

    // Reakcje silnika audio
    AudioEngine.onChange = () => this.onPlayingChanged();
    AudioEngine.onError = (soundId, message) => {
      const sound = this.sounds.find((x) => x.id === soundId);
      showToast((sound ? `„${sound.name}”: ` : '') + message, 'error');
    };

    this.setupDragAndDrop();
    await this.reload();

    // Skróty, których nie udało się zarejestrować przy starcie (zajął je inny program)
    const failed = await window.ktos.getFailedShortcuts();
    for (const f of failed) {
      showToast(`Skrót ${f.accel} dla ${f.label} nie działa – zajął go inny program. Ustaw inny.`, 'error');
      if (f.target.type === 'stopAll') this.stopField.classList.add('failed');
    }
  },

  showGlobalVolume() {
    this.el.globalVolumeValue.textContent = this.el.globalVolume.value + '%';
  },

  showMonitor() {
    this.el.monitor.classList.toggle('off', !AudioEngine.monitor);
    this.el.monitor.title = AudioEngine.monitor
      ? 'Odsłuch włączony – kliknij, żeby dźwięki słyszał tylko Discord'
      : 'Odsłuch wyłączony – kliknij, żeby znów słyszeć dźwięki';
  },

  // Ponowne wczytanie listy z procesu głównego i narysowanie kafelków
  async reload() {
    this.sounds = await window.ktos.listSounds();
    this.failedIds = new Set((await window.ktos.getFailedShortcuts())
      .filter((f) => f.target.type === 'sound').map((f) => f.target.id));
    this.render();
  },

  // Dźwięki po filtrach: wyszukiwarka + „Ulubione”. Ulubione zawsze na górze.
  visibleSounds() {
    const q = normalize(this.query.trim());
    return this.sounds
      .filter((s) => this.filter !== 'fav' || s.favorite)
      .filter((s) => !q || normalize(s.name).includes(q))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite));
  },

  // Odtworzenie po id (używane przez globalne skróty)
  playById(id) {
    const sound = this.sounds.find((s) => s.id === id);
    if (sound) this.play(sound);
  },

  // Adres pliku dźwięku – obsługiwany przez protokół ktos-sound w main.js
  soundUrl(sound) {
    return 'ktos-sound://sound/' + encodeURIComponent(sound.file);
  },

  async play(sound) {
    // Tryb „naciśnij ponownie = stop”: dźwięk już gra → zatrzymujemy go zamiast grać
    if (Settings.settings.pressAgainStops && AudioEngine.playingIds().has(sound.id)) {
      AudioEngine.stopSound(sound.id);
      return;
    }
    const errors = await AudioEngine.play(this.soundUrl(sound), sound.volume, 'both', sound.id);
    if (errors.length) {
      const msg = errors[0] && errors[0].message;
      showToast(msg && !msg.includes('setSinkId') && !msg.includes('device')
        ? msg
        : 'Nie udało się zagrać na jednym z wyjść – sprawdź Ustawienia.', 'error');
    }
  },

  // Rysowanie kafelków od nowa (po zmianie listy, filtra albo wyszukiwania)
  render() {
    const visible = this.visibleSounds();
    this.el.grid.innerHTML = '';
    for (const sound of visible) this.el.grid.appendChild(this.createTile(sound));

    this.el.countAll.textContent = this.sounds.length;
    this.el.countFav.textContent = this.sounds.filter((s) => s.favorite).length;

    // Pusta biblioteka / brak wyników
    const libraryEmpty = this.sounds.length === 0;
    this.el.empty.classList.toggle('hidden', !libraryEmpty);
    const noResults = !libraryEmpty && visible.length === 0;
    this.el.noResults.classList.toggle('hidden', !noResults);
    if (noResults) {
      this.el.noResultsText.textContent = this.query.trim()
        ? `Brak dźwięków pasujących do „${this.query.trim()}”.`
        : 'Nie masz jeszcze ulubionych. Kliknij ☆ na kafelku, żeby dodać.';
    }
    this.onPlayingChanged();
  },

  // Jeden kafelek. Tekst wstawiamy przez textContent (nigdy innerHTML),
  // żeby dziwna nazwa dźwięku nie mogła wstrzyknąć kodu.
  createTile(sound) {
    const tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.id = sound.id;
    tile.style.setProperty('--hue', hueFor(sound.id));

    // Duży przycisk z nazwą + pasek postępu
    const playBtn = document.createElement('button');
    playBtn.className = 'tile-play';
    playBtn.title = sound.shortcut ? `Zagraj (${sound.shortcut})` : 'Zagraj';
    const name = document.createElement('span');
    name.textContent = sound.name;
    const progress = document.createElement('span');
    progress.className = 'tile-progress';
    playBtn.append(name, progress);
    playBtn.addEventListener('click', () => this.play(sound));
    // Prawy przycisk myszy = zatrzymaj ten dźwięk
    playBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      AudioEngine.stopSound(sound.id);
    });

    // Gwiazdka (lewy górny róg)
    const fav = this.cornerButton(sound.favorite ? '★' : '☆',
      sound.favorite ? 'Usuń z ulubionych' : 'Dodaj do ulubionych', () => this.toggleFavorite(sound));
    fav.classList.add('tile-fav');
    fav.classList.toggle('on', !!sound.favorite);

    // Zmień nazwę / usuń (prawy górny róg, widoczne po najechaniu)
    const actions = document.createElement('div');
    actions.className = 'tile-actions';
    actions.append(
      this.cornerButton('✎', 'Zmień nazwę', () => this.startRename(tile, sound)),
      this.cornerButton('🗑', 'Usuń', () => this.remove(sound))
    );

    // Dół kafelka: głośność i skrót
    const footer = document.createElement('div');
    footer.className = 'tile-footer';

    const volumeRow = document.createElement('label');
    volumeRow.className = 'tile-volume';
    const volume = document.createElement('input');
    volume.type = 'range';
    volume.min = 0;
    volume.max = 100;
    volume.value = Math.round(sound.volume * 100);
    const volumeText = document.createElement('span');
    volumeText.textContent = volume.value + '%';
    volume.addEventListener('input', () => {
      sound.volume = volume.value / 100;
      volumeText.textContent = volume.value + '%';
      AudioEngine.setSoundVolume(sound.id, sound.volume);
    });
    volume.addEventListener('change', () => window.ktos.setSoundVolume(sound.id, sound.volume));
    volumeRow.append('🔊', volume, volumeText);

    // Pole skrótu globalnego. Po zmianie wczytujemy listę od nowa.
    const shortcut = ShortcutField.create(sound.shortcut, { type: 'sound', id: sound.id }, () => this.reload(), '⌨ Ustaw skrót');
    if (this.failedIds.has(sound.id)) {
      shortcut.classList.add('failed');
      shortcut.title = 'Ten skrót zajął inny program – kliknij, żeby ustawić inny';
    }

    footer.append(volumeRow, shortcut);
    tile.append(playBtn, fav, actions, footer);
    return tile;
  },

  cornerButton(symbol, title, onClick) {
    const btn = document.createElement('button');
    btn.className = 'corner-btn';
    btn.textContent = symbol;
    btn.title = title;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  },

  async toggleFavorite(sound) {
    const result = await window.ktos.setSoundFavorite(sound.id, !sound.favorite);
    if (result.sound) sound.favorite = result.sound.favorite;
    this.render();
  },

  // Zmiana nazwy „w miejscu”: przycisk z nazwą zamienia się w pole tekstowe.
  // Enter = zapisz, Esc = anuluj, kliknięcie obok = zapisz.
  startRename(tile, sound) {
    const playBtn = tile.querySelector('.tile-play');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tile-rename';
    input.value = sound.name;
    input.maxLength = 80;
    playBtn.replaceWith(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = async (save) => {
      if (finished) return;
      finished = true;
      if (save && input.value.trim() && input.value.trim() !== sound.name) {
        const result = await window.ktos.renameSound(sound.id, input.value);
        if (result.error) showToast(result.error, 'error');
      }
      await this.reload();
    };

    input.addEventListener('keydown', (e) => {
      e.stopPropagation();   // Esc tutaj nie zatrzymuje dźwięków
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  },

  async remove(sound) {
    if (!confirm(`Usunąć „${sound.name}” z biblioteki?\nPlik dźwięku zostanie skasowany z dysku.`)) return;
    AudioEngine.stopSound(sound.id);
    const result = await window.ktos.removeSound(sound.id);
    if (result.error) showToast(result.error, 'error');
    await this.reload();
  },

  // Wspólne podsumowanie importu (z okna „Otwórz” i z przeciągania)
  async showImportResult({ added, failed }) {
    if (added.length) {
      showToast(added.length === 1 ? `Dodano „${added[0].name}”.` : `Dodano ${added.length} dźwięków.`, 'ok');
    }
    // Każdy nieudany plik dostaje własny, czytelny komunikat (np. duplikat)
    for (const f of failed.slice(0, 5)) showToast(`„${f.name}”: ${f.error}`, 'error');
    if (failed.length > 5) showToast(`…i jeszcze ${failed.length - 5} plików nie dodano.`, 'error');
    if (added.length) await this.reload();
  },

  async addFiles() {
    this.showImportResult(await window.ktos.addSoundFiles());
  },

  // Przeciąganie plików z Eksploratora prosto do okna
  setupDragAndDrop() {
    let depth = 0;   // licznik, bo dragenter/dragleave odpalają się też dla elementów w środku
    const hasFiles = (e) => [...e.dataTransfer.types].includes('Files');

    document.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      if (currentView !== 'library') showView('library');
      this.el.dropOverlay.classList.remove('hidden');
    });
    document.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();   // bez tego „drop” się nie wydarzy
    });
    document.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) this.el.dropOverlay.classList.add('hidden');
    });
    document.addEventListener('drop', async (e) => {
      e.preventDefault();
      depth = 0;
      this.el.dropOverlay.classList.add('hidden');
      if (!e.dataTransfer.files.length) return;
      this.showImportResult(await window.ktos.importDroppedFiles(e.dataTransfer.files));
    });
  },

  // Coś zaczęło lub przestało grać: podświetlenie kafelków, „Teraz gra”, pasek postępu
  onPlayingChanged() {
    const ids = AudioEngine.playingIds();
    for (const tile of this.el.grid.children) {
      const playing = ids.has(tile.dataset.id);
      tile.classList.toggle('playing', playing);
      if (!playing) tile.querySelector('.tile-progress').style.width = '0';
    }

    const names = [...ids].map((id) => (this.sounds.find((s) => s.id === id) || {}).name).filter(Boolean);
    this.el.nowPlaying.textContent = names.length ? '▶ ' + names.join(', ') : 'Nic nie gra';
    this.el.nowPlaying.classList.toggle('active', names.length > 0);

    // Pętla animacji paska postępu działa tylko wtedy, gdy coś gra
    if (ids.size && !this.progressLoop) this.updateProgress();
  },

  updateProgress() {
    const ids = AudioEngine.playingIds();
    if (!ids.size) {
      this.progressLoop = null;
      return;
    }
    for (const tile of this.el.grid.children) {
      if (!ids.has(tile.dataset.id)) continue;
      const p = AudioEngine.progressOf(tile.dataset.id);
      tile.querySelector('.tile-progress').style.width = Math.max(0, p) * 100 + '%';
    }
    this.progressLoop = requestAnimationFrame(() => this.updateProgress());
  }
};
