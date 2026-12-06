// mic.js – przekazywanie mikrofonu do VB-Cable.
//
// Discord słucha „CABLE Output”, więc słyszy tylko to, co trafia do „CABLE Input”.
// Dźwięki z soundboardu już tam grają – tutaj dokładamy Twój głos:
//   mikrofon → (głośność) → wyjście dla Discorda (CABLE Input)
// Używamy Web Audio (AudioContext), bo ma mniejsze opóźnienie niż zwykły <audio>.

const MicPassthrough = {
  stream: null,      // strumień z mikrofonu
  ctx: null,         // AudioContext grający na wyjściu dla Discorda
  gain: null,        // węzeł głośności
  analyser: null,    // do paska poziomu głośności
  current: null,     // opis tego, co teraz działa (mikrofon, wyjście, filtry)
  volume: 1,
  muted: false,      // wyciszony skrótem – strumień działa dalej, tylko głośność = 0
  queue: Promise.resolve(),   // kolejka zmian, żeby szybkie kliknięcia się nie mieszały

  // Ustawia stan: włączone/wyłączone, który mikrofon, które wyjście.
  // Zwraca '' gdy wszystko OK albo tekst błędu do pokazania.
  apply(config) {
    this.queue = this.queue.then(() => this.applyNow(config)).catch((err) => this.errorText(err));
    return this.queue;
  },

  async applyNow({ enabled, inputId, outputId, volume, noiseSuppression, echoCancellation }) {
    this.setVolume(volume);
    if (!enabled || !outputId) {
      await this.stop();
      return '';
    }
    // Nic się nie zmieniło – nie restartujemy (restart = krótka przerwa w głosie)
    const key = JSON.stringify([inputId, outputId, !!noiseSuppression, !!echoCancellation]);
    if (this.current === key) return '';
    await this.stop();

    // Usuwanie szumu i echa robi wbudowany w Chromium moduł z WebRTC (ten sam co w Google Meet).
    // Robimy to tutaj, na samym mikrofonie – a nie w Discordzie, bo tam filtr
    // „wycinałby” też dźwięki z soundboardu (dla niego to też „szum”).
    // Automatyczne wzmocnienie wyłączamy – głośność ustawia suwak.
    const audio = { noiseSuppression: !!noiseSuppression, echoCancellation: !!echoCancellation, autoGainControl: false };
    if (inputId && inputId !== 'default') audio.deviceId = { exact: inputId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });

    // 'interactive' = najmniejsze opóźnienie; sinkId = na które urządzenie grać
    this.ctx = new AudioContext({ latencyHint: 'interactive', sinkId: outputId });
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this.muted ? 0 : this.volume;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.gain);
    this.gain.connect(this.analyser);
    this.gain.connect(this.ctx.destination);
    await this.ctx.resume();

    this.current = key;
    return '';
  },

  async stop() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.ctx) await this.ctx.close().catch(() => {});
    this.stream = null;
    this.ctx = null;
    this.gain = null;
    this.analyser = null;
    this.current = null;
  },

  setVolume(value) {
    this.volume = Number.isFinite(value) ? value : 1;
    if (this.gain) this.gain.gain.value = this.muted ? 0 : this.volume;
  },

  // Wyciszenie działa natychmiast (bez ponownego otwierania mikrofonu)
  setMuted(muted) {
    this.muted = muted;
    if (this.gain) this.gain.gain.value = muted ? 0 : this.volume;
  },

  isRunning() {
    return !!this.current;
  },

  // Poziom głośności 0..1 (do paska w Ustawieniach)
  level() {
    if (!this.analyser) return 0;
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (const v of data) sum += v * v;
    const rms = Math.sqrt(sum / data.length);
    return Math.min(1, rms * 4);   // *4, żeby zwykła mowa była dobrze widoczna
  },

  // Zamiana błędu przeglądarki na zrozumiały komunikat
  async errorText(err) {
    await this.stop();
    console.error('Mikrofon:', err);
    const name = err && err.name;
    if (name === 'NotAllowedError') {
      return 'Windows nie pozwala na dostęp do mikrofonu. Ustawienia Windows → Prywatność i zabezpieczenia → Mikrofon → włącz „Zezwalaj aplikacjom klasycznym na dostęp do mikrofonu”.';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return 'Nie znaleziono wybranego mikrofonu. Podłącz go albo wybierz inny i kliknij „Odśwież listę urządzeń”.';
    }
    if (name === 'NotReadableError') {
      return 'Mikrofon jest zajęty albo nie działa (może inny program używa go na wyłączność).';
    }
    return 'Nie udało się włączyć mikrofonu: ' + ((err && err.message) || err);
  }
};
