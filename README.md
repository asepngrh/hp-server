# HP Server

Panel web ringan untuk menjadikan HP Android nganggur sebagai server, diakses lewat Cloudflare Tunnel.
Isinya: ringkasan kondisi HP (baterai, CPU, RAM, penyimpanan), jaringan (sinyal, alamat IP, lalu lintas), pengelola file, terminal, dan kontrol HP.

## 1. Siapkan HP

1. Cek versi Android: **Setelan > Tentang ponsel**.
   - Android 7 ke atas: pasang **Termux** dari F-Droid (https://f-droid.org) atau GitHub `termux/termux-app`. Jangan dari Play Store.
   - Android 5/6: ambil APK varian **apt-android-5** dari halaman rilis GitHub `termux/termux-app`. Paketnya sudah lama tidak diperbarui, jadi sebagian langkah bisa gagal.

## 2. Pasang

Di Termux:

```bash
pkg update -y && pkg install -y git
cd ~
git clone https://github.com/asepngrh/hp-server.git
cd hp-server
bash install.sh
```

Di akhir kamu diminta membuat kata sandi (minimal 10 karakter). Pakai yang unik.

## Update

Setelah ada perubahan yang di-push dari PC:

```bash
cd ~/hp-server
bash update.sh
```

Lalu hentikan server (Ctrl+C) dan jalankan `bash start.sh` lagi. Kata sandi dan token tidak berubah.

## 3. Jalankan

```bash
bash start.sh
```

Cari baris `https://sesuatu.trycloudflare.com` lalu buka dari HP atau laptop mana pun.
Alamat ini **berubah setiap kali dijalankan** dan Cloudflare hanya menyediakannya untuk coba-coba.

## 4. Alamat tetap dengan domain sendiri (disarankan)

Butuh domain yang sudah ada di akun Cloudflare.

1. Buka dashboard Cloudflare > **Zero Trust** > **Networks** > **Tunnels** > buat tunnel tipe **Cloudflared**.
2. Salin **token** tunnel (teks panjang setelah `--token` pada perintah yang ditampilkan).
3. Tambahkan **Public hostname**, misalnya `hp.domainmu.com`, dengan service `HTTP` ke `127.0.0.1:8080`.
4. Di Termux, simpan token:

```bash
nano ~/.hp-server/token
```

Tempel token, simpan, lalu `chmod 600 ~/.hp-server/token` dan jalankan `bash start.sh`.

**Lapisan keamanan tambahan:** di Zero Trust > **Access** > **Applications**, lindungi `hp.domainmu.com`
dan izinkan hanya emailmu.

## Kontrol HP dan sinyal

Senter, getar, notifikasi, suara, serta info Wi-Fi dan sinyal seluler butuh **Termux:API**:

1. Pasang aplikasi **Termux:API** dari sumber yang sama dengan Termux-mu (jangan dicampur).
2. Di Termux: `pkg install termux-api`
3. Di Setelan Android > Aplikasi > Termux:API > Izin, aktifkan **Lokasi** (nama Wi-Fi dan kekuatan sinyal seluler) dan **Telepon** (operator).
   Di sebagian HP, layanan Lokasi juga harus menyala.

Tanpa itu panel tetap jalan, hanya bagian tersebut yang kosong.
Menu Jaringan menanyakan IP publik ke `cloudflare.com` dan mengukur respons ke `1.1.1.1`.

## Supaya tetap hidup

- Setelan > Baterai: izinkan Termux berjalan di latar belakang, dan aktifkan izin mulai otomatis (ColorOS suka mematikan aplikasi).
- Kunci Termux di daftar aplikasi terbaru.
- Jalan otomatis setelah HP restart: pasang aplikasi **Termux:Boot**, buka sekali, lalu:

```bash
mkdir -p ~/.termux/boot
printf '#!/data/data/com.termux/files/usr/bin/sh\nbash ~/hp-server/start.sh > ~/.hp-server/log.txt 2>&1\n' > ~/.termux/boot/hp-server
chmod +x ~/.termux/boot/hp-server
```

## Keselamatan baterai

HP lama yang dicas terus-menerus bisa membuat baterainya **menggembung** dan berisiko terbakar.
Taruh di tempat sejuk, jauh dari kasur atau kain, periksa bentuk baterai berkala, dan bila bisa pakai
colokan berjadwal (smart plug) supaya tidak mengecas 24 jam. Jika sudah menggembung, hentikan pemakaian.

## Keamanan

- Siapa pun yang tahu kata sandimu bisa menjalankan perintah di HP ini. Jangan simpan data pribadi di HP server.
- Kalau tidak butuh terminal, ubah `"terminal": false` di `~/.hp-server/config.json`.
- Ganti kata sandi: `python server.py --set-password`, lalu jalankan ulang (semua sesi lama keluar).

## Pengaturan

`~/.hp-server/config.json`: `port`, `root` (folder yang tampil di menu File, default `~/server-files`), `terminal`.
Menu File dibatasi ke folder itu; menu Terminal tidak dibatasi.
Unggahan lewat Cloudflare paket gratis maksimal 100 MB per file.
