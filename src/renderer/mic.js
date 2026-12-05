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
  current: null,     // { inputId, outputId } – co teraz działa
  volume: 1,
  queue: Promise.resolve(),   // kolejka zmian, żeby szybkie kliknięcia się nie mieszały

  // Ustawia stan: włączone/wyłączone, który mikrofon, które wyjście.
  // Zwraca '' gdy wszystko OK albo tekst błędu do pokazania.
  apply(config) {
    this.queue = this.queue.then(() => this.applyNow(config)).catch((err) => this.errorText(err));
    return this.queue;
  },

  async applyNow({ enabled, inputId, outputId, volume }) {
    this.setVolume(volume);
    if (!enabled || !outputId) {
      await this.stop();
      return '';
    }
    // Nic się nie zmieniło – nie restartujemy (restart = krótka przerwa w głosie)
    if (this.current && this.current.inputId === inputId && this.current.outputId === outputId) {
      return '';
    }
    await this.stop();

    // Wyłączamy obróbkę przeglądarki – Discord i tak robi własną (redukcja szumów, echo)
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (inputId && inputId !== 'default') audio.deviceId = { exact: inputId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });

    // 'interactive' = najmniejsze opóźnienie; sinkId = na które urządzenie grać
    this.ctx = new AudioContext({ latencyHint: 'interactive', sinkId: outputId });
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this.volume;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.gain);
    this.gain.connect(this.analyser);
    this.gain.connect(this.ctx.destination);
    await this.ctx.resume();

    this.current = { inputId, outputId };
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
    if (this.gain) this.gain.gain.value = this.volume;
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
