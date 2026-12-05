// vbcable.js – okno „Brak VB-Cable” z przyciskiem automatycznej instalacji.
// Pokazuje się przy starcie, gdy nie wykryto kabla (chyba że ktoś kliknął „Pomiń”),
// i po kliknięciu „Zainstaluj automatycznie” w Ustawieniach.

const VbCableSetup = {
  el: {
    modal: document.getElementById('vbcable-modal'),
    progress: document.getElementById('vbcable-modal-progress'),
    result: document.getElementById('vbcable-modal-result'),
    install: document.getElementById('vbcable-modal-install'),
    skip: document.getElementById('vbcable-modal-skip')
  },

  init() {
    this.el.install.addEventListener('click', () => this.install());
    this.el.skip.addEventListener('click', () => this.skip());
    document.getElementById('vbcable-install-settings').addEventListener('click', () => this.show());
    this.initCheck();

    const steps = {
      download: (p) => `Pobieram VB-Cable z vb-audio.com… ${p.percent || 0}%`,
      extract: () => 'Rozpakowuję…',
      verify: () => 'Sprawdzam podpis cyfrowy instalatora…',
      run: () => 'Zezwól na zmiany w oknie Windowsa, a potem w oknie VB-Audio kliknij „Install Driver”. Gdy instalacja się skończy, zamknij okno VB-Audio.'
    };
    window.ktos.onVbCableProgress((p) => {
      this.el.progress.textContent = steps[p.step] ? steps[p.step](p) : '';
      this.el.progress.classList.remove('hidden');
    });
  },

  // Przy starcie:
  //  – kabel zainstalowany przed restartem i teraz widoczny → okno „Zrobiłeś/aś to!”
  //  – kabla nie ma (i nikt nie kliknął „Pomiń”) → okno instalacji
  async showAtStartIfNeeded() {
    if (Settings.hasCable && Settings.settings.vbcableAwaitingRestart) {
      Settings.settings = await window.ktos.updateSettings({ vbcableAwaitingRestart: false });
      this.showCheck();
    } else if (!Settings.hasCable && !Settings.settings.vbcableSkip) {
      this.show();
    }
  },

  // ---- Okno „Zrobiłeś/aś to!” – sprawdzenie, czy słychać dźwięki ----
  // Po instalacji VB-Cable Windows czasem ustawia kabel jako domyślny głośnik.
  // Wtedy „Wyjście dla mnie” (domyślne) gra do kabla i nic nie słychać.
  initCheck() {
    const $ = (id) => document.getElementById(id);
    const play = () => AudioEngine.play(Settings.testToneUrl, 1, 'me');
    $('check-play').addEventListener('click', play);
    $('check-play-again').addEventListener('click', play);
    $('check-done').addEventListener('click', () => this.hideCheck());
    $('check-done-2').addEventListener('click', () => this.hideCheck());
    $('check-no-sound').addEventListener('click', () => {
      $('check-step-1').classList.add('hidden');
      $('check-step-2').classList.remove('hidden');
    });
    $('check-open-sound').addEventListener('click', () => window.ktos.openExternal('ms-settings:sound'));
  },

  showCheck() {
    document.getElementById('check-step-1').classList.remove('hidden');
    document.getElementById('check-step-2').classList.add('hidden');
    document.getElementById('vbcable-check-modal').classList.remove('hidden');
  },

  hideCheck() {
    document.getElementById('vbcable-check-modal').classList.add('hidden');
  },

  show() {
    this.el.progress.classList.add('hidden');
    this.el.result.classList.add('hidden');
    this.el.install.disabled = false;
    this.el.install.textContent = 'Zainstaluj VB-Cable';
    this.el.skip.textContent = 'Pomiń – używaj bez Discorda';
    this.el.modal.classList.remove('hidden');
  },

  hide() {
    this.el.modal.classList.add('hidden');
  },

  async skip() {
    // Zapamiętujemy „Pomiń” – instalację można zawsze włączyć w Ustawieniach.
    // (Gdy kabel już działa, przycisk to po prostu „Zamknij”.)
    if (!Settings.hasCable) {
      Settings.settings = await window.ktos.updateSettings({ vbcableSkip: true });
    }
    this.hide();
  },

  async install() {
    this.el.install.disabled = true;
    this.el.skip.disabled = true;
    this.el.result.classList.add('hidden');

    const res = await window.ktos.installVbCable();
    this.el.progress.classList.add('hidden');
    this.el.skip.disabled = false;

    if (!res.ok) {
      this.showResult(res.message, 'warn');
      this.el.install.disabled = false;
      this.el.install.textContent = 'Spróbuj ponownie';
      return;
    }

    // Sterownik czasem pojawia się od razu, a czasem dopiero po restarcie komputera
    await new Promise((r) => setTimeout(r, 2000));
    await Settings.loadDevices();
    if (Settings.hasCable) {
      // Kabel widać od razu – od razu sprawdzamy, czy słychać dźwięki
      this.hide();
      this.showCheck();
      return;
    } else {
      // Zapamiętujemy, żeby po restarcie pokazać okno „Zrobiłeś/aś to!”
      Settings.settings = await window.ktos.updateSettings({ vbcableAwaitingRestart: true });
      this.showResult('Instalator się zakończył, ale Windows jeszcze nie widzi kabla. ' +
        'Uruchom ponownie komputer – po restarcie KtosBoard sam go wykryje. ' +
        '(Jeśli w oknie VB-Audio nie kliknąłeś „Install Driver”, spróbuj jeszcze raz.)', 'warn');
      this.el.install.disabled = false;
      this.el.install.textContent = 'Spróbuj ponownie';
    }
    this.el.skip.textContent = 'Zamknij';
  },

  showResult(text, kind) {
    this.el.result.textContent = text;
    this.el.result.className = 'notice ' + kind;
  }
};
