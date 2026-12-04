// settings.js – widok „Ustawienia”: wybór wyjść dźwięku i wykrywanie VB-Cable.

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
    vbMissing: document.getElementById('vbcable-missing')
  },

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
    const overlapBox = document.getElementById('overlap');
    overlapBox.checked = this.settings.overlap;
    AudioEngine.overlap = this.settings.overlap;
    overlapBox.addEventListener('change', async () => {
      AudioEngine.overlap = overlapBox.checked;
      this.settings = await window.ktos.updateSettings({ overlap: overlapBox.checked });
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

    // Windows zgłasza podłączenie/odłączenie słuchawek – odświeżamy wtedy listę
    navigator.mediaDevices.addEventListener('devicechange', () => this.loadDevices());

    await this.loadDevices();
  },

  // Pobranie listy wyjść audio i wypełnienie obu list rozwijanych
  async loadDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    this.outputs = devices.filter((d) => d.kind === 'audiooutput');

    const s = this.settings;
    // Szukamy zapisanego urządzenia po id, a jeśli id się zmieniło – po nazwie
    const meId = this.findDevice(s.outputMeId, s.outputMeLabel) || 'default';
    let discordId = this.findDevice(s.outputDiscordId, s.outputDiscordLabel) || '';

    // VB-Cable: szukamy urządzenia, którego nazwa zawiera „CABLE Input”
    // Pomijamy wpisy „Default”/„Communications” – to tylko aliasy Windowsa,
    // które mogą później wskazywać na inne urządzenie.
    const cable = this.outputs.find((d) => d.label.includes('CABLE Input') &&
      d.deviceId !== 'default' && d.deviceId !== 'communications');
    // Jeśli Discord nie ma jeszcze ustawionego wyjścia, a kabel jest – wybieramy go sami
    if (!discordId && cable && !s.outputDiscordId) discordId = cable.deviceId;

    this.fillSelect(this.el.me, meId, false);
    this.fillSelect(this.el.discord, discordId, true);

    this.el.vbOk.classList.toggle('hidden', !cable);
    this.el.vbMissing.classList.toggle('hidden', !!cable);

    await this.saveChoice();
  },

  // Zwraca id urządzenia, jeśli nadal istnieje (po id albo po nazwie)
  findDevice(id, label) {
    if (!id) return '';
    if (this.outputs.some((d) => d.deviceId === id)) return id;
    const byLabel = label && this.outputs.find((d) => d.label === label);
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
      discordText.textContent = discordLabel.includes('CABLE') ? 'VB-Cable' : this.shortName(discordLabel);
      discordDot.className = discordLabel.includes('CABLE') ? 'dot ok' : 'dot warn';
    }
  },

  // Ostrzeżenia o typowych pomyłkach w konfiguracji
  checkWarnings(meId, discordId) {
    const labelOf = (id) => (this.outputs.find((d) => d.deviceId === id) || {}).label || '';
    let msg = '';
    if (discordId && labelOf(discordId) === labelOf(meId)) {
      msg = 'Oba wyjścia to to samo urządzenie – dźwięk zagra podwójnie, a Discord go nie dostanie.';
    } else if (labelOf(meId).includes('CABLE Input')) {
      msg = '„Wyjście dla mnie” to VB-Cable – nie usłyszysz dźwięków. Wybierz słuchawki lub głośniki.';
    } else if (discordId && !labelOf(discordId).includes('CABLE')) {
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
