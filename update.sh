#!/data/data/com.termux/files/usr/bin/bash
# Ambil versi terbaru dari GitHub. Setelah itu jalankan ulang start.sh.
cd "$(dirname "$0")" || exit 1
git pull --ff-only || { echo "Update gagal. Kalau kamu mengubah file di HP, simpan dulu dengan: git stash"; exit 1; }
echo "Selesai. Hentikan server (Ctrl+C) lalu jalankan lagi: bash start.sh"
