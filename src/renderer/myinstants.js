// myinstants.js – widok „Myinstants”: nawigacja, pasek „Dodać…?” i komunikaty.
// Sama strona żyje w procesie głównym (WebContentsView). Tutaj tylko mówimy mu,
// gdzie ma ją narysować, i reagujemy na jego zdarzenia.

const Myinstants = {
  active: false,      // czy zakładka jest otwarta
  hasError: false,    // czy pokazujemy komunikat błędu zamiast strony
  offerId: null,      // id aktualnej propozycji „Dodać…?”
  hintText: '',
  messageTimer: null,

  el: {
    host: document.getElementById('browser-host'),
    back: document.getElementById('nav-back'),
    forward: document.getElementById('nav-forward'),
    url: document.getElementById('nav-url'),
    message: document.getElementById('browser-message'),
    offerBar: document.getElementById('offer-bar'),
    offerName: document.getElementById('offer-name'),
    offerAccept: document.getElementById('offer-accept'),
    error: document.getElementById('browser-error'),
    errorText: document.getElementById('browser-error-text')
  },

  init() {
    this.hintText = this.el.message.textContent.trim();

    // Przyciski nawigacji
    this.el.back.addEventListener('click', () => window.ktos.browserNavigate('back'));
    this.el.forward.addEventListener('click', () => window.ktos.browserNavigate('forward'));
    document.getElementById('nav-reload').addEventListener('click', () => window.ktos.browserNavigate('reload'));
    document.getElementById('nav-home').addEventListener('click', () => window.ktos.browserNavigate('home'));
    document.getElementById('browser-retry').addEventListener('click', () => this.retry());

    // Pasek „Dodać…?”
    this.el.offerAccept.addEventListener('click', () => this.accept());
    document.getElementById('offer-reject').addEventListener('click', () => this.reject());
    this.el.offerName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.accept();
      if (e.key === 'Escape') this.reject();
    });

    // Zdarzenia z procesu głównego
    window.ktos.onBrowserState((state) => this.updateState(state));
    window.ktos.onBrowserOffer((offer) => this.showOffer(offer));
    window.ktos.onBrowserMessage((msg) => this.showMessage(msg.text, msg.type));
    window.ktos.onBrowserError((err) => this.showError(err.text));

    // Za każdym razem, gdy zmienia się rozmiar miejsca na stronę – podajemy nowy prostokąt
    new ResizeObserver(() => this.sendBounds()).observe(this.el.host);
  },

  // Wywoływane przy przełączaniu zakładek
  setActive(active) {
    this.active = active;
    this.updateVisibility();
    if (active) this.sendBounds();
  },

  // Strona jest widoczna tylko na tej zakładce i tylko gdy nie ma błędu
  updateVisibility() {
    window.ktos.browserSetVisible(this.active && !this.hasError);
  },

  sendBounds() {
    const r = this.el.host.getBoundingClientRect();
    window.ktos.browserSetBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
  },

  updateState(state) {
    this.el.back.disabled = !state.canGoBack;
    this.el.forward.disabled = !state.canGoForward;
    this.el.url.textContent = (state.loading ? '⏳ ' : '') + state.url;
  },

  // Komunikat w pasku nad stroną. Po kilku sekundach wraca wskazówka.
  showMessage(text, type = 'info') {
    clearTimeout(this.messageTimer);
    this.el.message.textContent = text;
    this.el.message.className = 'browser-bar ' + type;
    this.messageTimer = setTimeout(() => {
      this.el.message.textContent = this.hintText;
      this.el.message.className = 'browser-bar info';
    }, type === 'error' ? 8000 : 5000);
  },

  showOffer(offer) {
    this.offerId = offer.id;
    this.el.offerName.value = offer.name;
    this.el.offerAccept.disabled = false;
    this.el.offerAccept.textContent = 'Dodaj';
    this.el.offerBar.classList.remove('hidden');
    this.el.offerName.focus();
    this.el.offerName.select();
  },

  hideOffer() {
    this.offerId = null;
    this.el.offerBar.classList.add('hidden');
  },

  async accept() {
    if (!this.offerId || this.el.offerAccept.disabled) return;
    const id = this.offerId;
    this.el.offerAccept.disabled = true;
    this.el.offerAccept.textContent = 'Pobieram…';

    const result = await window.ktos.acceptOffer(id, this.el.offerName.value);
    // W międzyczasie mogła przyjść nowa propozycja – wtedy jej nie chowamy
    if (this.offerId === id) this.hideOffer();

    if (result.error) {
      this.showMessage(result.error, 'error');
    } else {
      this.showMessage(`Dodano „${result.sound.name}” do biblioteki.`, 'ok');
      await Library.reload();
    }
  },

  reject() {
    window.ktos.rejectOffer();
    this.hideOffer();
  },

  // Błąd wczytywania: chowamy stronę i pokazujemy komunikat z przyciskiem
  showError(text) {
    this.hasError = true;
    this.el.errorText.textContent = text;
    this.el.error.classList.remove('hidden');
    this.updateVisibility();
  },

  retry() {
    this.hasError = false;
    this.el.error.classList.add('hidden');
    this.updateVisibility();
    window.ktos.browserNavigate('reload');
  }
};
