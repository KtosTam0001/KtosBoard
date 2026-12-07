// settings.js – widok „Ustawienia”: wybór wyjść dźwięku i wykrywanie VB-Cable.

// Czy to urządzenie VB-Cable? Starsze wersje sterownika nazywają się „CABLE Input”/„CABLE Output”,
// a nowsze Windows potrafi nazwać po prostu „Głośniki (VB-Audio Virtual Cable)”
// albo „CABLE In 16 Ch (...)”. Dlatego sprawdzamy też nazwę sterownika w nawiasie.
function isCable(label) {
  return /VB-Audio Virtual Cable|CABLE In|CABLE Out/i.test(label || '');
}

// Suwak głośności mikrofonu ma pozycje 0..100, ale pokazuje 0..10000%:
//  – pierwsza połowa (0..50) to zwykłe 0..200% (po 4% na krok),
//  – druga połowa (50..100) rośnie wykładniczo od 200% do 10000% („tryb zniszczenia”).
function micSliderToPercent(pos) {
  if (pos <= 50) return pos * 4;
  return 200 * Math.pow(50, (pos - 50) / 50);
}
function micPercentToSlider(percent) {
  if (percent <= 200) return percent / 4;
  return 50 + 50 * Math.log(percent / 200) / Math.log(50);
}
// Napis obok suwaka, np. „150%” albo „🔥 3500%”
function micPercentText(percent) {
  const rounded = percent > 1000 ? Math.round(percent / 100) * 100 : Math.round(percent);
  return (percent > 200 ? '🔥 ' : '') + rounded + '%';
}

const Settings = {
  settings: null,      // kopia ustawień z pliku JSON
  outputs: [],         // lista urządzeń wyjściowych z systemu
  testToneUrl: null,

  // Skróty do elementów strony
  el: {
    me: document.getElementById('output-me'),
    discord: document.getElementById('output-discord'),
    warning: document.getElementById('output-warning'),
    vbOk: document.getElementById('vbcable-ok'),
    vbMissing: document.getElementById('vbcable-missing'),
    micEnabled: document.getElementById('mic-enabled'),
    micInput: document.getElementById('mic-input'),
    micVolume: document.getElementById('mic-volume'),
    micVolumeValue: document.getElementById('mic-volume-value'),
    micError: document.getElementById('mic-error')
  },
  inputs: [],          // lista mikrofonów z systemu

  async init() {
    this.settings = await window.ktos.getSettings();
    AudioEngine.setGlobalVolume(this.settings.globalVolume);
    this.testToneUrl = createTestToneUrl();

    // Zmiana wyboru w listach → zapis do pliku
    this.el.me.addEventListener('change', () => this.saveChoice());
    this.el.discord.addEventListener('change', () => this.saveChoice());

    document.getElementById('test-me').addEventListener('click', () => this.test('me'));
    document.getElementById('test-discord').addEventListener('click', () => this.test('discord'));
    document.getElementById('test-both').addEventListener('click', () => this.test('both'));
    document.getElementById('refresh-devices').addEventListener('click', () => this.loadDevices());
    document.getElementById('open-vbcable').addEventListener('click', () => {
      window.ktos.openExternal('https://vb-audio.com/Cable/');
    });

    // Nakładanie tego samego dźwięku
    // Co robi ponowne naciśnięcie grającego dźwięku. Zapisujemy to w dwóch polach:
    // overlap (nakładanie) i pressAgainStops (zatrzymanie) – „od początku” = oba false.
    const s = this.settings;
    const mode = s.pressAgainStops ? 'stop' : s.overlap ? 'overlap' : 'restart';
    AudioEngine.overlap = s.overlap && !s.pressAgainStops;
    for (const radio of document.querySelectorAll('input[name="repeat-mode"]')) {
      radio.checked = radio.value === mode;
      radio.addEventListener('change', async () => {
        AudioEngine.overlap = radio.value === 'overlap';
        this.settings = await window.ktos.updateSettings({
          overlap: radio.value === 'overlap',
          pressAgainStops: radio.value === 'stop'
        });
      });
    }

    // Ogranicznik głośności dla Discorda
    const limiterBox = document.getElementById('discord-limiter');
    limiterBox.checked = s.discordLimiter;
    AudioEngine.limiter = s.discordLimiter;
    limiterBox.addEventListener('change', async () => {
      AudioEngine.limiter = limiterBox.checked;
      this.settings = await window.ktos.updateSettings({ discordLimiter: limiterBox.checked });
    });

    // O aplikacji
    document.getElementById('app-version').textContent = 'v' + (await window.ktos.getVersion());
    document.getElementById('open-data-folder').addEventListener('click', () => window.ktos.openDataFolder());

    // Aktualizacje
    document.getElementById('update-check').addEventListener('click', async () => {
      this.showUpdate(await window.ktos.checkForUpdates());
    });
    document.getElementById('update-install').addEventListener('click', () => window.ktos.installUpdate());
    window.ktos.onUpdateStatus((state) => this.showUpdate(state));
    this.showUpdate(await window.ktos.getUpdateState());

    // Kliknięcie statusu wyjść w nagłówku → Ustawienia
    document.getElementById('output-status').addEventListener('click', () => showView('settings'));

    // Autostart – stan czytamy z Windowsa, nie z pliku (ktoś mógł go wyłączyć w Menedżerze zadań)
    const autostartBox = document.getElementById('autostart');
    autostartBox.checked = await window.ktos.getAutostart();
    autostartBox.addEventListener('change', async () => {
      autostartBox.checked = await window.ktos.setAutostart(autostartBox.checked);
      showToast(autostartBox.checked ? 'KtosBoard będzie startować z Windowsem.' : 'Wyłączono autostart.', 'ok');
    });
    // Zmiana z menu ikony w zasobniku
    window.ktos.onAutostartChanged((enabled) => { autostartBox.checked = enabled; });

    this.initMic();

    // Windows zgłasza podłączenie/odłączenie słuchawek – odświeżamy wtedy listę
    navigator.mediaDevices.addEventListener('devicechange', () => this.loadDevices());

    await this.loadDevices();
  },

  // Pobranie listy wyjść audio i wypełnienie obu list rozwijanych
  async loadDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    this.outputs = devices.filter((d) => d.kind === 'audiooutput');
    this.inputs = devices.filter((d) => d.kind === 'audioinput');

    const s = this.settings;
    // Mikrofon: zapisany (po id albo nazwie), a jak go nie ma – domyślny Windowsa
    let micId = this.findDevice(s.micInputId, s.micInputLabel, this.inputs) || 'default';
    // Po instalacji VB-Cable Windows często ustawia „CABLE Output” jako domyślny mikrofon.
    // Wtedy zamiast „domyślnego” bierzemy pierwszy prawdziwy mikrofon z listy.
    const labelOfMic = (id) => (this.inputs.find((d) => d.deviceId === id) || {}).label || '';
    if (micId === 'default' && isCable(labelOfMic('default'))) {
      const real = this.inputs.find((d) => !isCable(d.label) &&
        d.deviceId !== 'default' && d.deviceId !== 'communications');
      if (real) micId = real.deviceId;
    }
    this.fillMicSelect(micId);
    // Szukamy zapisanego urządzenia po id, a jeśli id się zmieniło – po nazwie
    const meId = this.findDevice(s.outputMeId, s.outputMeLabel) || 'default';
    let discordId = this.findDevice(s.outputDiscordId, s.outputDiscordLabel) || '';

    // VB-Cable: szukamy wejścia kabla (patrz isCable). Pomijamy wpisy „Default”/„Communications”
    // – to tylko aliasy Windowsa, które mogą później wskazywać na inne urządzenie.
    // Wolimy zwykły kabel (2 kanały) niż „CABLE In 16 Ch” z nowszych wersji sterownika.
    const cables = this.outputs.filter((d) => isCable(d.label) &&
      d.deviceId !== 'default' && d.deviceId !== 'communications');
    const cable = cables.find((d) => !/16 ?Ch/i.test(d.label)) || cables[0];
    // Jeśli Discord nie ma jeszcze ustawionego wyjścia, a kabel jest – wybieramy go sami
    if (!discordId && cable && !s.outputDiscordId) discordId = cable.deviceId;

    this.fillSelect(this.el.me, meId, false);
    this.fillSelect(this.el.discord, discordId, true);

    this.hasCable = !!cable;
    this.el.vbOk.classList.toggle('hidden', !cable);
    this.el.vbMissing.classList.toggle('hidden', !!cable);

    await this.saveChoice();
  },

  // Zwraca id urządzenia, jeśli nadal istnieje (po id albo po nazwie)
  findDevice(id, label, list = this.outputs) {
    if (!id) return '';
    if (list.some((d) => d.deviceId === id)) return id;
    const byLabel = label && list.find((d) => d.label === label);
    return byLabel ? byLabel.deviceId : '';
  },

  // Wypełnienie <select> urządzeniami. allowNone = opcja „Nie wysyłaj”
  fillSelect(select, selectedId, allowNone) {
    select.innerHTML = '';
    if (allowNone) {
      select.add(new Option('— Nie wysyłaj do Discorda —', ''));
    }
    for (const d of this.outputs) {
      // Bez nazwy pokazujemy chociaż początek id
      const name = d.label || 'Urządzenie ' + d.deviceId.slice(0, 8);
      select.add(new Option(name, d.deviceId));
    }
    select.value = selectedId;
  },

  // Zapis wybranych urządzeń do pliku i przekazanie ich do silnika audio
  async saveChoice() {
    const meId = this.el.me.value || 'default';
    const discordId = this.el.discord.value;
    const labelOf = (id) => (this.outputs.find((d) => d.deviceId === id) || {}).label || '';

    this.settings = await window.ktos.updateSettings({
      outputMeId: meId,
      outputMeLabel: labelOf(meId),
      outputDiscordId: discordId,
      outputDiscordLabel: labelOf(discordId)
    });
    AudioEngine.setOutputs(meId, discordId);
    this.checkWarnings(meId, discordId);
    this.updateHeaderStatus(labelOf(meId), labelOf(discordId));
    await this.applyMic();
  },

  // ---- Mikrofon do Discorda ----
  initMic() {
    const s = this.settings;
    this.el.micEnabled.checked = s.micPassthrough;
    this.el.micVolume.value = micPercentToSlider(s.micVolume * 100);
    this.el.micVolumeValue.textContent = micPercentText(s.micVolume * 100);

    this.el.micEnabled.addEventListener('change', () => this.saveMic());
    this.el.micInput.addEventListener('change', () => this.saveMic());
    // Podczas przesuwania suwaka zmieniamy głośność od razu, a zapisujemy po puszczeniu
    this.el.micVolume.addEventListener('input', () => {
      const percent = micSliderToPercent(Number(this.el.micVolume.value));
      this.el.micVolumeValue.textContent = micPercentText(percent);
      MicPassthrough.setVolume(percent / 100);
    });
    this.el.micVolume.addEventListener('change', () => this.saveMic());

    // Usuwanie szumu i echa
    const noise = document.getElementById('mic-noise');
    const echo = document.getElementById('mic-echo');
    noise.checked = s.micNoiseSuppression;
    echo.checked = s.micEchoCancellation;
    noise.addEventListener('change', () => this.saveMic());
    echo.addEventListener('change', () => this.saveMic());

    // Skrót „wycisz / włącz mikrofon” i kapsułka w nagłówku (kliknięcie też przełącza)
    const field = ShortcutField.create(s.micToggleShortcut, { type: 'micToggle' }, null, '⌨ Ustaw skrót');
    document.getElementById('mic-shortcut-slot').replaceWith(field);
    document.getElementById('mic-status').addEventListener('click', () => this.toggleMicMute());

    // Pasek poziomu głosu – odświeżany przy każdej klatce obrazu
    const bar = document.getElementById('mic-meter-bar');
    const draw = () => {
      bar.style.width = Math.round(MicPassthrough.level() * 100) + '%';
      requestAnimationFrame(draw);
    };
    draw();
  },

  // Lista mikrofonów w <select>
  fillMicSelect(selectedId) {
    const select = this.el.micInput;
    select.innerHTML = '';
    for (const d of this.inputs) {
      select.add(new Option(d.label || 'Mikrofon ' + d.deviceId.slice(0, 8), d.deviceId));
    }
    if (!this.inputs.length) select.add(new Option('— Nie wykryto mikrofonu —', 'default'));
    select.value = selectedId;
    if (!select.value && select.options.length) select.selectedIndex = 0;
  },

  async saveMic() {
    const id = this.el.micInput.value || 'default';
    const label = (this.inputs.find((d) => d.deviceId === id) || {}).label || '';
    this.settings = await window.ktos.updateSettings({
      micPassthrough: this.el.micEnabled.checked,
      micInputId: id,
      micInputLabel: label,
      micVolume: micSliderToPercent(Number(this.el.micVolume.value)) / 100,
      micNoiseSuppression: document.getElementById('mic-noise').checked,
      micEchoCancellation: document.getElementById('mic-echo').checked
    });
    await this.applyMic();
  },

  // Wyciszenie / włączenie mikrofonu (skrót, kliknięcie w nagłówku)
  toggleMicMute() {
    if (!MicPassthrough.isRunning()) {
      showToast('Przekazywanie mikrofonu jest wyłączone – włącz je w Ustawieniach → „Mikrofon do Discorda”.', 'info');
      return;
    }
    MicPassthrough.setMuted(!MicPassthrough.muted);
    this.updateMicStatus();
    showToast(MicPassthrough.muted ? 'Mikrofon wyciszony – Discord nie słyszy Twojego głosu.' : 'Mikrofon włączony.', 'info');
  },

  // Kapsułka „Mikrofon” w nagłówku: zielona = działa, czerwona = wyciszony, szara = wyłączony
  updateMicStatus() {
    const text = document.getElementById('mic-status-text');
    const dot = document.getElementById('mic-status-dot');
    if (!MicPassthrough.isRunning()) {
      text.textContent = 'wyłączony';
      dot.className = 'dot';
    } else if (MicPassthrough.muted) {
      text.textContent = 'wyciszony';
      dot.className = 'dot off';
    } else {
      text.textContent = 'włączony';
      dot.className = 'dot ok';
    }
  },

  // Włącza/wyłącza przekazywanie zgodnie z ustawieniami i pokazuje ewentualny błąd
  async applyMic() {
    const s = this.settings;
    // Kabel („CABLE Output”) jako mikrofon = pętla: kabel słyszałby sam siebie i piszczał
    const micLabel = this.el.micInput.selectedOptions[0] ? this.el.micInput.selectedOptions[0].text : '';
    const loop = isCable(micLabel);
    let error = await MicPassthrough.apply({
      enabled: s.micPassthrough && !loop,
      inputId: this.el.micInput.value || 'default',
      outputId: AudioEngine.discordId,
      volume: s.micVolume,
      noiseSuppression: s.micNoiseSuppression,
      echoCancellation: s.micEchoCancellation
    });
    this.updateMicStatus();
    if (!error && s.micPassthrough && loop) {
      error = 'Wybrany mikrofon to VB-Cable („CABLE Output”), a nie Twój prawdziwy mikrofon – wybierz inny z listy.';
    } else if (!error && s.micPassthrough && !AudioEngine.discordId) {
      error = 'Najpierw ustaw wyżej „Wyjście dla Discorda” (CABLE Input).';
    }
    this.el.micError.textContent = error;
    this.el.micError.classList.toggle('hidden', !error);

    // Bez zgody na mikrofon Windows nie podaje nazw urządzeń. Po pierwszym
    // udanym włączeniu odświeżamy listę raz, żeby pokazać prawdziwe nazwy.
    if (MicPassthrough.isRunning() && !this.micLabelsLoaded && this.inputs.some((d) => !d.label)) {
      this.micLabelsLoaded = true;
      await this.loadDevices();
    }
  },

  // Opis stanu aktualizacji w karcie „Aktualizacje”
  showUpdate(u) {
    const texts = {
      idle: 'Aplikacja sprawdzi aktualizacje chwilę po starcie.',
      dev: 'Aktualizacje działają tylko w wersji zainstalowanej instalatorem (nie przy „npm start”).',
      'not-configured': 'Aktualizacje nie są jeszcze skonfigurowane – w package.json brakuje loginu GitHub.',
      checking: 'Sprawdzam, czy jest nowa wersja…',
      latest: 'Masz najnowszą wersję. ✓',
      downloading: `Pobieram wersję ${u.version || ''}… ${u.percent || 0}%`,
      downloaded: `Wersja ${u.version} jest gotowa. Zainstaluje się przy zamknięciu aplikacji – albo kliknij przycisk poniżej.`,
      error: u.message || 'Błąd sprawdzania aktualizacji.'
    };
    document.getElementById('update-status').textContent = texts[u.state] || '';
    document.getElementById('update-progress').classList.toggle('hidden', u.state !== 'downloading');
    document.getElementById('update-progress-bar').style.width = (u.percent || 0) + '%';
    document.getElementById('update-install').classList.toggle('hidden', u.state !== 'downloaded');
    document.getElementById('update-check').disabled = ['checking', 'downloading', 'downloaded', 'dev', 'not-configured'].includes(u.state);
    // Pobrana aktualizacja – krótki komunikat, nawet gdy jesteś na innej zakładce
    if (u.state === 'downloaded' && this.lastUpdateState !== 'downloaded') {
      showToast(`Pobrano KtosBoard ${u.version}. Zainstaluje się przy następnym uruchomieniu.`, 'ok');
    }
    this.lastUpdateState = u.state;
  },

  // Krótka nazwa urządzenia do nagłówka: „Default - Głośniki (Realtek(R) Audio)” → „Głośniki”
  shortName(label) {
    return label.replace(/^(Default|Communications|Domyślne|Komunikacja)\s*-\s*/i, '').replace(/\s*\(.*$/, '') || label;
  },

  // Kropki w nagłówku: zielona = OK, pomarańczowa = coś podejrzanego, czerwona = brak
  updateHeaderStatus(meLabel, discordLabel) {
    document.getElementById('status-me').textContent = this.shortName(meLabel) || 'domyślne';
    document.getElementById('status-me-dot').className = 'dot ok';

    const discordText = document.getElementById('status-discord');
    const discordDot = document.getElementById('status-discord-dot');
    if (!discordLabel) {
      discordText.textContent = 'nie ustawiono';
      discordDot.className = 'dot off';
    } else {
      discordText.textContent = isCable(discordLabel) ? 'VB-Cable' : this.shortName(discordLabel);
      discordDot.className = isCable(discordLabel) ? 'dot ok' : 'dot warn';
    }
  },

  // Ostrzeżenia o typowych pomyłkach w konfiguracji
  checkWarnings(meId, discordId) {
    const labelOf = (id) => (this.outputs.find((d) => d.deviceId === id) || {}).label || '';
    let msg = '';
    if (discordId && labelOf(discordId) === labelOf(meId)) {
      msg = 'Oba wyjścia to to samo urządzenie – dźwięk zagra podwójnie, a Discord go nie dostanie.';
    } else if (isCable(labelOf(meId))) {
      msg = '„Wyjście dla mnie” to VB-Cable – nie usłyszysz dźwięków. Wybierz słuchawki lub głośniki.';
    } else if (discordId && !isCable(labelOf(discordId))) {
      msg = '„Wyjście dla Discorda” to nie VB-Cable – Discord prawdopodobnie tego nie usłyszy.';
    }
    this.el.warning.textContent = msg;
    this.el.warning.classList.toggle('hidden', !msg);
  },

  // Odtworzenie dźwięku testowego na wybranym wyjściu
  async test(targets) {
    if (targets === 'discord' && !AudioEngine.discordId) {
      alert('Najpierw wybierz „Wyjście dla Discorda”.');
      return;
    }
    const errors = await AudioEngine.play(this.testToneUrl, 1, targets);
    if (errors.length) {
      alert('Nie udało się odtworzyć na jednym z wyjść. Urządzenie mogło zostać odłączone – kliknij „Odśwież listę urządzeń”.\n\n' + errors[0]);
    }
  }
};
