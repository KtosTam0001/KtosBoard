// shortcuts.js (interfejs) – pole do przypisywania skrótu: kliknij i naciśnij kombinację.
// Zamienia naciśnięte klawisze na zapis rozumiany przez Electrona, np. "Ctrl+Shift+1".

// Klawisze, które wolno przypisać BEZ Ctrl/Alt/Shift/Win. Pozostałe (litery, cyfry…)
// wymagają modyfikatora, bo inaczej nie dałoby się normalnie pisać w innych programach.
const SOLO_ALLOWED = /^(F\d{1,2}|num.*|Insert|Home|End|PageUp|PageDown|Pause|Scrolllock|Media.*|Volume.*)$/;

// e.code (fizyczny klawisz, niezależny od układu klawiatury) → nazwa klawisza w Electronie
function codeToKey(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);            // KeyA → A
  if (/^Digit\d$/.test(code)) return code.slice(5);             // Digit1 → 1
  if (/^F\d{1,2}$/.test(code)) return code;                     // F1..F24
  if (/^Numpad\d$/.test(code)) return 'num' + code.slice(6);    // Numpad1 → num1
  const map = {
    NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult',
    NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Tab: 'Tab',
    Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    Pause: 'Pause', ScrollLock: 'Scrolllock',
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
    MediaPlayPause: 'MediaPlayPause', MediaStop: 'MediaStop',
    MediaTrackNext: 'MediaNextTrack', MediaTrackPrevious: 'MediaPreviousTrack',
    AudioVolumeUp: 'VolumeUp', AudioVolumeDown: 'VolumeDown', AudioVolumeMute: 'VolumeMute'
  };
  return map[code] || null;   // null = klawisz nieobsługiwany
}

// Same modyfikatory jako tekst, np. "Ctrl+Shift+"
function modifiersOf(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Super');   // klawisz Windows
  return parts;
}

const ShortcutField = {
  // Tworzy przycisk-pole. target: { type: 'sound', id } albo { type: 'stopAll' }
  // onChanged() wywoływane po udanej zmianie (np. żeby odświeżyć listę).
  create(accel, target, onChanged, emptyText = 'Brak skrótu') {
    const field = document.createElement('button');
    field.className = 'shortcut-field';
    let capturing = false;

    const showIdle = () => {
      field.classList.remove('capturing');
      field.textContent = accel ? '⌨ ' + accel.replace(/\+/g, ' + ') : emptyText;
      field.classList.toggle('empty', !accel);
      field.title = 'Kliknij, żeby ustawić globalny skrót';
    };

    const stop = (resumeShortcuts) => {
      if (!capturing) return;
      capturing = false;
      if (resumeShortcuts) window.ktos.resumeShortcuts();
      showIdle();
    };

    const save = async (newAccel) => {
      capturing = false;
      field.textContent = 'Zapisuję…';
      // assign sam włącza z powrotem pozostałe skróty
      const result = await window.ktos.assignShortcut(target, newAccel);
      if (result.error) {
        showToast(result.error, 'error');
      } else {
        accel = newAccel;
        showToast(newAccel ? `Ustawiono skrót ${newAccel}.` : 'Usunięto skrót.', 'ok');
        if (onChanged) onChanged();
      }
      field.classList.remove('failed');
      showIdle();
      field.blur();
    };

    field.addEventListener('click', () => {
      if (capturing) return;
      capturing = true;
      window.ktos.suspendShortcuts();
      field.classList.add('capturing');
      field.textContent = 'Naciśnij kombinację…';
      field.title = 'Esc = anuluj, Backspace = usuń skrót';
    });

    field.addEventListener('keydown', (e) => {
      if (!capturing) return;
      // Nie pozwalamy, żeby klawisz zadziałał gdzie indziej (np. Esc = zatrzymaj wszystko)
      e.preventDefault();
      e.stopPropagation();

      const mods = modifiersOf(e);
      const isModifierOnly = ['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(e.key);

      if (!mods.length && e.code === 'Escape') return stop(true);
      if (!mods.length && (e.code === 'Backspace' || e.code === 'Delete')) return save('');

      if (isModifierOnly) {
        // Podgląd w trakcie: "Ctrl+Shift+…"
        field.textContent = mods.join('+') + '+…';
        return;
      }

      const key = codeToKey(e.code);
      if (!key) {
        showToast('Tego klawisza nie da się użyć w skrócie. Spróbuj innego.', 'error');
        return;
      }
      if (!mods.length && !SOLO_ALLOWED.test(key)) {
        showToast('Dodaj Ctrl, Alt lub Shift – sam klawisz blokowałby pisanie w innych programach. ' +
          'Bez modyfikatora można używać tylko F1–F24 i klawiatury numerycznej.', 'error');
        return;
      }
      save([...mods, key].join('+'));
    });

    // Kliknięcie gdzie indziej = anuluj
    field.addEventListener('blur', () => stop(true));

    showIdle();
    return field;
  }
};
