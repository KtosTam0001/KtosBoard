// vbcable.js – pobieranie i uruchamianie instalatora VB-Cable.
//
// VB-Cable to darmowy (donationware) sterownik firmy VB-Audio. Jego licencja nie pozwala
// dołączać go do naszego instalatora, a VB-Audio prosi, żeby instalować go z ich strony.
// Dlatego robimy to tak:
//   1. pobieramy oficjalne archiwum z download.vb-audio.com,
//   2. rozpakowujemy je do folderu tymczasowego,
//   3. sprawdzamy podpis cyfrowy instalatora (czy na pewno pochodzi od VB-Audio),
//   4. uruchamiamy go w tle jako administrator – Windows pokaże tylko okno zgody (UAC).

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { app, net } = require('electron');

const PAGE_URL = 'https://vb-audio.com/Cable/';
// Zapasowy adres, gdyby nie udało się go odczytać ze strony
const FALLBACK_ZIP = 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip';
const ZIP_PATTERN = /https:\/\/download\.vb-audio\.com\/Download_CABLE\/VBCABLE_Driver_Pack(\d+)\.zip/g;
const MAX_ZIP_SIZE = 50 * 1024 * 1024;

let busy = false;

// Uruchomienie krótkiego polecenia PowerShell. Ścieżki przekazujemy przez zmienne
// środowiskowe, a nie wklejamy w tekst polecenia – wtedy nic nie popsują znaki w nazwach.
function powershell(command, env) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
      { env: { ...process.env, ...env }, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim()));
        else resolve(stdout.trim());
      });
  });
}

// Najnowszy adres archiwum ze strony VB-Audio (numer „Pack” rośnie z wersjami)
async function findZipUrl() {
  try {
    const html = await (await net.fetch(PAGE_URL)).text();
    const found = [...html.matchAll(ZIP_PATTERN)].sort((a, b) => Number(b[1]) - Number(a[1]));
    if (found.length) return found[0][0];
  } catch {
    // brak internetu albo zmiana strony – próbujemy adresu zapasowego
  }
  return FALLBACK_ZIP;
}

// Pobranie archiwum z paskiem postępu
async function download(url, file, onProgress) {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`Serwer VB-Audio odpowiedział błędem ${res.status}.`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > MAX_ZIP_SIZE) throw new Error('Plik do pobrania jest podejrzanie duży.');

  const chunks = [];
  let received = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > MAX_ZIP_SIZE) throw new Error('Plik do pobrania jest podejrzanie duży.');
    chunks.push(value);
    if (total) onProgress(Math.round((received / total) * 100));
  }
  fs.writeFileSync(file, Buffer.concat(chunks));
}

// Wybór instalatora pasującego do Windowsa (64-bit, ARM albo 32-bit)
function pickSetup(dir) {
  const names = process.arch === 'arm64'
    ? ['VBCABLE_Setup_ARM64.exe', 'VBCABLE_Setup_x64.exe']
    : process.arch === 'x64' ? ['VBCABLE_Setup_x64.exe'] : ['VBCABLE_Setup.exe'];
  for (const name of names) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) return full;
  }
  throw new Error('W pobranym archiwum nie ma instalatora VB-Cable.');
}

// Sprawdzenie podpisu cyfrowego: plik nie może być zmieniony i musi być od VB-Audio
async function checkSignature(exe) {
  const out = await powershell(
    // (bez cudzysłowów " w poleceniu – Windows potrafi je zgubić przy przekazywaniu)
    '$s = Get-AuthenticodeSignature -LiteralPath $env:KTOS_EXE; $s.Status.ToString() + \'|\' + $s.SignerCertificate.Subject',
    { KTOS_EXE: exe });
  const [status, subject = ''] = out.split('|');
  // Instalatory VB-Audio podpisuje autor programu: „BUREL VINCENT Entrepreneur individuel”
  if (status !== 'Valid' || !/BUREL VINCENT|VB-Audio/i.test(subject)) {
    throw new Error(`Instalator nie ma prawidłowego podpisu VB-Audio (${status}, ${subject || 'brak podpisu'}).`);
  }
}

// Cała instalacja. onStep({ step, percent }) – informacje dla okna w aplikacji.
// Zwraca { ok: true } albo { ok: false, cancelled?, message }.
async function install(onStep) {
  if (busy) return { ok: false, message: 'Instalacja już trwa.' };
  busy = true;
  const work = path.join(app.getPath('temp'), 'ktosboard-vbcable');
  try {
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work, { recursive: true });

    onStep({ step: 'download', percent: 0 });
    const zip = path.join(work, 'vbcable.zip');
    await download(await findZipUrl(), zip, (percent) => onStep({ step: 'download', percent }));

    onStep({ step: 'extract' });
    const dir = path.join(work, 'files');
    await powershell('Expand-Archive -LiteralPath $env:KTOS_ZIP -DestinationPath $env:KTOS_DIR -Force',
      { KTOS_ZIP: zip, KTOS_DIR: dir });

    const exe = pickSetup(dir);
    onStep({ step: 'verify' });
    await checkSignature(exe);

    // -Verb RunAs = „Uruchom jako administrator” (okno UAC), -Wait = czekamy na koniec.
    // Opcje instalatora VB-Audio: -i = zainstaluj, -h = bez okna (w tle).
    // Okna zgody Windowsa (UAC i ewentualnie „Zainstalować oprogramowanie urządzenia?”)
    // nie da się pominąć – sterownik zawsze wymaga zgody użytkownika.
    onStep({ step: 'run' });
    try {
      await powershell('Start-Process -FilePath $env:KTOS_EXE -ArgumentList \'-i\',\'-h\' -WorkingDirectory $env:KTOS_DIR -Verb RunAs -Wait',
        { KTOS_EXE: exe, KTOS_DIR: dir });
    } catch {
      // Najczęściej: ktoś kliknął „Nie” w oknie UAC
      return { ok: false, cancelled: true, message: 'Instalacja została anulowana (brak zgody administratora).' };
    }
    return { ok: true };
  } catch (err) {
    console.error('VB-Cable:', err);
    return { ok: false, message: err.message || String(err) };
  } finally {
    busy = false;
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { install };
