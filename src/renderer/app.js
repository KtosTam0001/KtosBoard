// app.js – start interfejsu, przełączanie widoków i krótkie komunikaty (toasty).

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === 'view-' + name);
  });
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.view === name);
  });
  currentView = name;
  // Strona myinstants jest osobnym „oknem w oknie” – trzeba ją pokazać/ukryć ręcznie
  Myinstants.setActive(name === 'myinstants');
}

let currentView = 'library';

// Komunikat w prawym dolnym rogu, znika sam po kilku sekundach.
// type: 'ok' | 'error' | 'info'
function showToast(message, type = 'info') {
  // Na zakładce Myinstants róg okna zakrywa strona, więc pokazujemy komunikat w pasku nad nią
  if (currentView === 'myinstants') {
    Myinstants.showMessage(message, type);
    return;
  }
  const toast = document.createElement('div');
  toast.className = 'toast ' + type;
  toast.textContent = message;
  toast.addEventListener('click', () => toast.remove());   // kliknięcie zamyka
  const box = document.getElementById('toasts');
  box.appendChild(toast);
  // Najwyżej 5 komunikatów naraz – najstarsze znikają
  while (box.children.length > 5) box.firstChild.remove();
  setTimeout(() => toast.remove(), type === 'error' ? 7000 : 3500);
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => showView(tab.dataset.view));
});

// Skróty działające tylko w oknie aplikacji:
//   Esc    = zatrzymaj wszystko
//   Ctrl+F = przejdź do wyszukiwarki w Bibliotece
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.tagName !== 'INPUT') AudioEngine.stopAll();
  if (e.ctrlKey && e.code === 'KeyF') {
    e.preventDefault();
    showView('library');
    Library.el.search.focus();
    Library.el.search.select();
  }
});

async function start() {
  Myinstants.init();
  showView('library');
  // Najpierw ustawienia (wybór wyjść audio), potem biblioteka
  await Settings.init();
  await Library.init();
  // Brak VB-Cable → okno z propozycją instalacji
  VbCableSetup.init();
  VbCableSetup.showAtStartIfNeeded();
}

start().catch((err) => {
  console.error(err);
  alert('Błąd podczas uruchamiania: ' + err.message);
});
