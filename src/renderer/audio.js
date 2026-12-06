// audio.js – silnik odtwarzania.
// Każdy dźwięk gramy dwa razy jednocześnie: na „Wyjściu dla mnie” i na „Wyjściu dla Discorda”.
// Do wyboru urządzenia służy HTMLMediaElement.setSinkId(idUrządzenia).

const AudioEngine = {
  meId: 'default',        // id wyjścia dla mnie
  discordId: '',          // id wyjścia dla Discorda ('' = nie grać tam)
  globalVolume: 0.8,      // 0..1
  monitor: true,          // „Odsłuch”: false = dźwięki słyszy tylko Discord
  overlap: false,         // true = ten sam dźwięk może grać kilka razy naraz
  maxPlayers: 32,         // bezpiecznik: tyle odtwarzaczy naraz, więcej nie
  limiter: true,          // ogranicznik głośności na wyjściu dla Discorda
  discordBus: null,       // { ctx, input, sinkId } – Web Audio z ogranicznikiem (patrz getDiscordBus)
  playing: new Set(),     // wszystkie aktualnie grające elementy <audio>

  // Funkcje, które interfejs może podpiąć:
  onChange: null,         // wywoływana, gdy coś zaczyna/przestaje grać
  onError: null,          // wywoływana przy błędzie odtwarzania (soundId, komunikat)

  // Ustawienie urządzeń (wywołuje settings.js)
  setOutputs(meId, discordId) {
    this.meId = meId || 'default';
    this.discordId = discordId || '';
  },

  // Zmiana głośności globalnej działa od razu, także na grające dźwięki
  setGlobalVolume(value) {
    this.globalVolume = value;
    for (const p of this.playing) this.applyVolume(p);
  },

  // Zmiana głośności jednego dźwięku w trakcie grania
  setSoundVolume(soundId, value) {
    for (const p of this.playing) {
      if (p.soundId === soundId) {
        p.soundVolume = value;
        this.applyVolume(p);
      }
    }
  },

  // Włączenie/wyłączenie odsłuchu działa od razu, także na grające dźwięki
  setMonitor(on) {
    this.monitor = on;
    for (const p of this.playing) {
      if (p.isMonitor) p.muted = !on;
    }
  },

  // Postęp dźwięku 0..1 (do paska na kafelku). -1 = nie gra.
  progressOf(soundId) {
    let best = -1;
    for (const p of this.playing) {
      if (p.soundId === soundId && p.duration > 0) best = Math.max(best, p.currentTime / p.duration);
    }
    return best;
  },

  // Głośność końcowa = głośność dźwięku × głośność globalna
  applyVolume(player) {
    player.volume = Math.min(1, Math.max(0, player.soundVolume * this.globalVolume));
  },

  // Lista id dźwięków, które teraz grają (do podświetlania kafelków)
  playingIds() {
    return new Set([...this.playing].map((p) => p.soundId));
  },

  changed() {
    if (this.onChange) this.onChange();
  },

  // Usunięcie odtwarzacza z listy grających
  forget(player) {
    this.release(player);
    if (this.playing.delete(player)) this.changed();
  },

  // Zatrzymanie odtwarzacza i odpięcie go od ogranicznika (inaczej zostawałby w pamięci)
  release(player) {
    player.pause();
    if (player.busSource) {
      player.busSource.disconnect();
      player.busSource = null;
    }
  },

  // Ogranicznik głośności dla Discorda.
  // Dźwięki z myinstants bywają bardzo głośne (tzw. „earrape”). Ogranicznik (kompresor
  // z dużym „ratio”) przycisza tylko to, co przekracza próg – zwykłe dźwięki gra bez zmian.
  // Działa na Web Audio: <audio> → ogranicznik → AudioContext grający na kablu.
  getDiscordBus() {
    if (this.discordBus && this.discordBus.sinkId === this.discordId) return this.discordBus;
    if (this.discordBus) this.discordBus.ctx.close().catch(() => {});

    const ctx = new AudioContext({ latencyHint: 'interactive', sinkId: this.discordId });
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;   // dB – od tej głośności zaczyna przyciszać
    limiter.knee.value = 0;          // twardo, bez „miękkiego” przejścia
    limiter.ratio.value = 20;        // 20:1 – prawie ściana, głośniej już się nie da
    limiter.attack.value = 0.002;    // reaguje w 2 ms
    limiter.release.value = 0.2;     // puszcza po 200 ms
    // Kompresor w Chromium sam dokłada stałe podgłośnienie („makeup gain”) – przy tych
    // ustawieniach ok. 1,93× (zmierzone). Odejmujemy je, żeby ciche i zwykłe dźwięki
    // grały na Discordzie tak samo jak bez ogranicznika, a przyciszane były tylko głośne.
    const undoMakeup = ctx.createGain();
    undoMakeup.gain.value = 1 / 1.927;
    limiter.connect(undoMakeup);
    undoMakeup.connect(ctx.destination);
    this.discordBus = { ctx, input: limiter, sinkId: this.discordId };
    return this.discordBus;
  },

  // Przygotowanie jednego odtwarzacza na danym urządzeniu
  // viaLimiter = true → gramy przez ogranicznik (tylko wyjście dla Discorda)
  async createPlayer(url, deviceId, soundVolume, soundId, viaLimiter = false) {
    const player = new Audio();
    player.soundId = soundId;
    player.soundVolume = soundVolume;
    this.applyVolume(player);
    if (viaLimiter) {
      // 'anonymous' + zgoda CORS z main.js – bez tego Web Audio dostałby samą ciszę
      player.crossOrigin = 'anonymous';
      player.src = url;
      const bus = this.getDiscordBus();
      player.busSource = bus.ctx.createMediaElementSource(player);
      player.busSource.connect(bus.input);
      await bus.ctx.resume();
      player.addEventListener('ended', () => this.forget(player));
      return player;
    }
    player.src = url;
    // 'default' oznacza domyślne urządzenie Windowsa – wtedy nie trzeba setSinkId
    if (deviceId && deviceId !== 'default') {
      await player.setSinkId(deviceId);
    }
    player.addEventListener('ended', () => this.forget(player));
    return player;
  },

  // Zatrzymanie jednego dźwięku (na obu wyjściach)
  stopSound(soundId) {
    for (const p of this.playing) {
      if (p.soundId === soundId) {
        this.release(p);
        this.playing.delete(p);
      }
    }
    this.changed();
  },

  // Odtworzenie dźwięku. targets: 'both' | 'me' | 'discord'
  // soundVolume to głośność samego dźwięku (0..1), mnożona przez globalną.
  // Ponowne kliknięcie grającego dźwięku zaczyna go od początku
  // (chyba że włączone jest nakładanie – wtedy gra jeszcze raz, „na wierzchu”).
  async play(url, soundVolume = 1, targets = 'both', soundId = 'test') {
    if (!this.overlap || soundId === 'test') this.stopSound(soundId);
    if (this.playing.size >= this.maxPlayers) {
      return [new Error('Za dużo dźwięków naraz – zatrzymaj coś albo użyj „Zatrzymaj wszystko”.')];
    }
    const jobs = [];

    // Przy wyłączonym odsłuchu gramy u mnie tylko testy z Ustawień (targets 'me')
    const toMe = targets === 'me' || (targets === 'both' && this.monitor);
    if (toMe) {
      jobs.push(this.createPlayer(url, this.meId, soundVolume, soundId).then((p) => {
        p.isMonitor = true;   // ten odtwarzacz to „odsłuch” – można go wyciszyć w locie
        return p;
      }));
    }
    if (!toMe && !this.discordId) {
      return [new Error('Odsłuch jest wyłączony, a wyjście dla Discorda nie jest ustawione – nikt by tego nie usłyszał.')];
    }
    if ((targets === 'both' || targets === 'discord') && this.discordId) {
      jobs.push(this.createPlayer(url, this.discordId, soundVolume, soundId, this.limiter));
    }

    // Najpierw przygotowujemy oba odtwarzacze, potem startujemy je razem,
    // żeby dźwięk na obu wyjściach zaczął się w tym samym momencie.
    const results = await Promise.allSettled(jobs);
    const errors = [];
    const players = [];
    for (const r of results) {
      if (r.status === 'fulfilled') players.push(r.value);
      else errors.push(r.reason);
    }

    // Przygotowanie odtwarzaczy chwilę trwa. Jeśli w tym czasie ktoś kliknął ten sam
    // dźwięk jeszcze raz (albo spamuje skrótem), zatrzymujemy tamte odtwarzacze teraz –
    // inaczej dźwięki i tak by się nałożyły.
    if (!this.overlap || soundId === 'test') {
      for (const p of this.playing) {
        if (p.soundId === soundId) {
          this.release(p);
          this.playing.delete(p);
        }
      }
    }

    let reported = false;   // błąd pokazujemy raz, a nie osobno dla każdego wyjścia
    for (const p of players) {
      this.playing.add(p);
      p.play().catch((err) => {
        this.forget(p);
        // AbortError = ktoś zatrzymał dźwięk, zanim zaczął grać – to nie błąd
        if (err.name === 'AbortError' || reported) return;
        reported = true;
        console.error('Błąd odtwarzania:', err);
        if (this.onError) this.onError(soundId, 'Nie można odtworzyć pliku (może jest uszkodzony albo usunięty).');
      });
    }
    this.changed();

    // Zwracamy błędy (np. odłączone urządzenie), żeby interfejs mógł je pokazać
    return errors;
  },

  // „Zatrzymaj wszystko”
  stopAll() {
    for (const p of this.playing) this.release(p);
    this.playing.clear();
    this.changed();
  }
};

// Dźwięk testowy: krótki sygnał „bip-bip” wygenerowany w kodzie jako plik WAV,
// więc nie potrzebujemy żadnego pliku na dysku ani internetu.
function createTestToneUrl() {
  const sampleRate = 44100;
  const seconds = 0.6;
  const count = Math.floor(sampleRate * seconds);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);

  // Nagłówek pliku WAV (16-bit, mono)
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + count * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);            // format PCM
  view.setUint16(22, 1, true);            // 1 kanał
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, count * 2, true);

  // Próbki: dwa „bipy” 880 Hz z przerwą
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const on = t < 0.2 || (t > 0.35 && t < 0.55);
    const sample = on ? Math.sin(2 * Math.PI * 880 * t) * 0.4 : 0;
    view.setInt16(44 + i * 2, sample * 32767, true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}
