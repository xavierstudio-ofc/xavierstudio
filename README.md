# XavierStudio

Aplikasi Android klien chat Z.ai (port dari `zai-chat.js`). UI web di `WebView`, jaringan lewat OkHttp (streaming SSE).

## Membuat APK lewat GitHub
1. Buat repositori baru di GitHub, lalu upload **seluruh isi folder ini** (termasuk folder `.github`).
2. Buka tab **Actions** → workflow **Build XavierStudio APK** (jalan otomatis saat push, atau tekan *Run workflow*).
3. Setelah hijau, buka run-nya → bagian **Artifacts** → unduh `XavierStudio-apk` → ekstrak → `XavierStudio.apk`.
4. Pasang di HP (izinkan "pasang dari sumber tidak dikenal").

## Struktur
- `app/src/main/java/.../MainActivity.kt` — WebView + jembatan jaringan native (OkHttp, streaming)
- `app/src/main/java/.../LoginActivity.kt` — login Z.ai lewat browser bawaan, mengambil cookie/token
- `app/src/main/assets/` — `index.html`, `style.css`, `app.js` (UI), `zai.js` (klien Z.ai), `md.js` (markdown + blok kode), `icons.js`
- `.github/workflows/build-apk.yml` — build otomatis

## Catatan
- Kredensial (token/cookie) hanya disimpan di penyimpanan lokal aplikasi; tidak ada yang di-hardcode.
- Ini klien tak resmi untuk endpoint frontend chat.z.ai. Endpoint, versi frontend, atau signature bisa berubah sewaktu-waktu.
  Bila server menolak signature, coba Pengaturan → Lanjutan → "Kunci perantara signature" = hex.
- Bila server meminta captcha, selesaikan di browser dengan akun sendiri lalu tempel `captcha_verify_param` di Pengaturan. Tidak ada bypass captcha.
