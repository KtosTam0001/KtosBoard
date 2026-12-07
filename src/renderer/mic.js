// mic.js – przekazywanie mikrofonu do VB-Cable.
//
// Discord słucha „CABLE Output”, więc słyszy tylko to, co trafia do „CABLE Input”.
// Dźwięki z soundboardu już tam grają – tutaj dokładamy Twój głos:
//   mikrofon → głośność → „zniszczenie” → filtry → wyciszenie → wyjście dla Discorda
// Używamy Web Audio (AudioContext), bo ma mniejsze opóźnienie niż zwykły <audio>.
//
// „Zniszczenie” (celowe psucie jakości) włącza się powyżej 200% głośności:
// im wyżej, tym mocniejszy przester, mniej „bitów” (dźwięk jak ze starej gry)
// i węższe pasmo (jak przez telefon). Przy 10000% zostaje sam chrobot.
const CLEAN_MAX = 2;        // do 200% dźwięk jest czysty
const VOLUME_MAX = 100;     // 10000%

const MicPassthrough = {
  stream: null,      // strumień z mikrofonu
  ctx: null,         // AudioContext grający na wyjściu dla Discorda
  gain: null,        // węzeł głośności (przed przesterem)
  shaper: null,      // przester + obniżanie jakości (WaveShaper)
  highpass: null,    // obcina basy
  lowpass: null,     // obcina wysokie tony
  muteGain: null,    // wyciszanie skrótem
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
    this.shaper = this.ctx.createWaveShaper();
    this.highpass = this.ctx.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.lowpass = this.ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.muteGain = this.ctx.createGain();
    this.muteGain.gain.value = this.muted ? 0 : 1;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;

    source.connect(this.gain);
    this.gain.connect(this.shaper);
    this.shaper.connect(this.highpass);
    this.highpass.connect(this.lowpass);
    this.lowpass.connect(this.muteGain);
    this.lowpass.connect(this.analyser);
    this.muteGain.connect(this.ctx.destination);
    this.updateEffect();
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
    this.shaper = null;
    this.highpass = null;
    this.lowpass = null;
    this.muteGain = null;
    this.analyser = null;
    this.current = null;
  },

  setVolume(value) {
    this.volume = Number.isFinite(value) ? Math.min(VOLUME_MAX, Math.max(0, value)) : 1;
    this.updateEffect();
  },

  // Wyciszenie działa natychmiast (bez ponownego otwierania mikrofonu)
  setMuted(muted) {
    this.muted = muted;
    if (this.muteGain) this.muteGain.gain.value = muted ? 0 : 1;
  },

  // Siła „zniszczenia” 0..1: 0 do 200%, potem rośnie aż do 1 przy 10000%.
  // Skala logarytmiczna – każde podwojenie głośności psuje mniej więcej tak samo.
  damage() {
    if (this.volume <= CLEAN_MAX) return 0;
    return Math.min(1, Math.log(this.volume / CLEAN_MAX) / Math.log(VOLUME_MAX / CLEAN_MAX));
  },

  // Ustawienie głośności i efektu zgodnie z this.volume
  updateEffect() {
    if (!this.gain) return;
    const d = this.damage();
    this.gain.gain.value = this.volume;

    // Krzywa WaveShapera: dla każdej próbki wejściowej (-1..1) mówi, co ma wyjść.
    //  – przester: tanh „spłaszcza” szczyty, im większe k, tym bardziej (aż do prostokąta)
    //  – mniej bitów: zaokrąglamy do coraz mniejszej liczby poziomów (16 → 3 bity)
    // Wszystko powyżej 1 i tak jest obcinane, więc głośność rośnie dalej tylko „w brud”.
    const size = 2048;
    const curve = new Float32Array(size);
    const k = 1 + d * 30;
    const bits = 16 - d * 13;
    const levels = Math.pow(2, bits - 1);
    for (let i = 0; i < size; i++) {
      const x = (i / (size - 1)) * 2 - 1;
      let y = d === 0 ? x : Math.tanh(k * x) / Math.tanh(k);
      y = Math.round(y * levels) / levels;
      curve[i] = y;
    }
    this.shaper.curve = curve;

    // Pasmo zwęża się: 20 Hz–20 kHz (czysto) → ok. 600 Hz–3 kHz (jak przez stary telefon)
    this.highpass.frequency.value = 20 + d * 580;
    this.lowpass.frequency.value = 20000 - d * 17000;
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
