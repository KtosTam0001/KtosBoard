// intro.js – animacja otwierania i zamykania okna.
// Proces główny wysyła „window:opening” i „window:closing” (patrz tray.js),
// a tu przełączamy klasy CSS na zasłonie #intro. Same animacje są w styles.css.

const Intro = {
  el: document.getElementById('intro'),
  firstOpen: true,   // pierwsze otwarcie = pełna animacja, kolejne = krótka
  timers: [],

  init() {
    this.splitTitle();
    window.ktos.onWindowOpening(() => this.open());
    window.ktos.onWindowClosing(() => this.close());
    // Kliknięcie w zasłonę pomija animację
    this.el.addEventListener('click', () => {
      if (!this.el.classList.contains('closing')) this.finish();
    });
  },

  // Dzielimy napis na osobne litery, żeby każda wskakiwała po kolei
  splitTitle() {
    const title = document.getElementById('intro-title');
    const text = title.textContent;
    title.textContent = '';
    [...text].forEach((letter, i) => {
      const span = document.createElement('span');
      span.textContent = letter;
      span.style.animationDelay = (0.25 + i * 0.045) + 's';
      title.appendChild(span);
    });
  },

  // Ustawia klasę stanu: '' (czeka), 'full', 'leave', 'closing', 'hidden'
  setState(state) {
    this.el.classList.remove('full', 'leave', 'closing', 'hidden');
    if (state) this.el.classList.add(state);
  },

  // Uruchomienie czegoś po czasie; wszystkie odliczania można anulować naraz
  later(ms, fn) {
    this.timers.push(setTimeout(fn, ms));
  },

  clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  },

  open() {
    this.clearTimers();
    if (this.firstOpen) {
      // Pełne intro: ikona, napis, słupki, a po chwili zasłona odjeżdża
      this.firstOpen = false;
      this.setState('full');
      this.later(1300, () => this.finish());
    } else {
      // Powrót z zasobnika: krótko – logo znika i widać aplikację
      this.finish();
    }
  },

  // Zasłona znika, a aplikacja „wjeżdża” lekkim przybliżeniem
  finish() {
    if (this.el.classList.contains('hidden') || this.el.classList.contains('leave')) return;
    this.clearTimers();
    this.firstOpen = false;
    this.setState('leave');
    document.body.classList.remove('app-enter');
    void document.body.offsetWidth;   // restart animacji CSS
    document.body.classList.add('app-enter');
    this.later(450, () => this.setState('hidden'));
  },

  // Zamykanie: zasłona wraca, słupki opadają (okno znika – robi to tray.js)
  close() {
    this.clearTimers();
    this.setState('closing');
  }
};

Intro.init();
