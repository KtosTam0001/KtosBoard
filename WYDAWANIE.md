# Wydawanie nowych wersji KtosBoard (automatyczne aktualizacje)

KtosBoard aktualizuje się sam przez **GitHub Releases**:
zainstalowana aplikacja co kilka godzin sprawdza na GitHubie plik `latest.yml` z najnowszego wydania.
Gdy jest tam wyższa wersja, pobiera instalator w tle i instaluje go przy zamknięciu aplikacji.
Biblioteka dźwięków (`%APPDATA%\KtosBoard`) przy aktualizacji zostaje nietknięta.

Pliki wgrywasz ręcznie przez stronę GitHuba, więc **nie potrzebujesz żadnego tokenu**.
Aplikacja zna tylko Twój login i nazwę repozytorium, bez haseł.

## Jednorazowa konfiguracja

1. **Repozytorium na GitHubie**
   - github.com → **New repository** → nazwa `KtosBoard`.
   - Widoczność: **Public**. Aplikacje znajomych pobierają aktualizacje bez logowania,
     a z prywatnego repozytorium się nie da.
   - Zaznacz **Add a README file**. Do wydania potrzebny jest choć jeden commit.
   - Kodu nie musisz tam wrzucać. Wydania (instalatory) działają niezależnie od kodu.

2. **Login w `package.json`**
   W sekcji `build.publish` zamień `TWOJ-LOGIN-GITHUB` na swój login z GitHuba.
   Od tej chwili każdy zbudowany instalator będzie sprawdzał aktualizacje w tym repozytorium.

## Wydanie nowej wersji

1. **Podbij numer wersji** w `package.json`, np. `0.2.0` → `0.2.1`.
   Aktualizacja zadziała tylko wtedy, gdy nowy numer jest **wyższy** od zainstalowanego.

2. **Zbuduj instalator** w PowerShellu, w folderze projektu:

   ```powershell
   npm run dist
   ```

   W folderze `dist` pojawią się m.in. trzy pliki, które są potrzebne:
   - `KtosBoard-Setup-0.2.1.exe` – instalator,
   - `KtosBoard-Setup-0.2.1.exe.blockmap` – dzięki niemu aplikacja pobiera tylko zmienione kawałki,
   - `latest.yml` – „wizytówka” wersji, którą czytają aplikacje znajomych.

3. **Wgraj je na GitHuba**
   - Repozytorium → **Releases** (po prawej) → **Draft a new release**.
   - **Choose a tag** → wpisz `v0.2.1` (litera „v” + numer z `package.json`) → **Create new tag**.
   - Tytuł dowolny, np. `KtosBoard 0.2.1`. W opisie możesz wypisać, co się zmieniło.
   - Przeciągnij trzy pliki z folderu `dist` w pole **Attach binaries**.
   - Nie zaznaczaj „Set as a pre-release”, bo aplikacje szukają zwykłego, najnowszego wydania.
   - Kliknij **Publish release**.

4. W ciągu kilku godzin (albo od razu po kliknięciu **Ustawienia → Aktualizacje → Sprawdź teraz**)
   aplikacje znajomych pobiorą nową wersję.

### Częste pomyłki
- **Nie podbito wersji.** Aplikacja uzna, że ma już najnowszą.
- **Brak `latest.yml` w wydaniu.** Aplikacja pokaże błąd sprawdzania aktualizacji.
- **Pliki z różnych wersji.** Wgrywaj zawsze trzy pliki z jednego `npm run dist`.

## Pierwsza instalacja u znajomych

- Znajomy pobiera `KtosBoard-Setup-X.Y.Z.exe` z zakładki Releases i go uruchamia.
- Windows może pokazać „System Windows ochronił komputer”, bo aplikacja nie ma płatnego podpisu cyfrowego.
  Trzeba kliknąć **Więcej informacji** → **Uruchom mimo to**.
- Kolejne wersje instalują się już same.
