#!/data/data/com.termux/files/usr/bin/bash
# Pasang kebutuhan HP Server di Termux. Jalankan: bash install.sh
cd "$(dirname "$0")" || exit 1

echo "== Memperbarui daftar paket"
pkg update -y

echo "== Memasang Python"
pkg install -y python || { echo "Gagal memasang Python"; exit 1; }

pkg install -y ca-certificates

echo "== Memasang cloudflared"
if ! pkg install -y cloudflared; then
  echo "Paket cloudflared tidak tersedia, mengunduh rilis resmi dari GitHub Cloudflare..."
  case "$(uname -m)" in
    aarch64) ARCH=arm64 ;;
    armv7l|armv8l|arm) ARCH=arm ;;
    *) echo "Arsitektur $(uname -m) tidak didukung"; exit 1 ;;
  esac
  pkg install -y curl proot resolv-conf
  curl -fL -o "$PREFIX/bin/cloudflared" \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH" || exit 1
  chmod +x "$PREFIX/bin/cloudflared"
  # Binary resmi butuh /etc/resolv.conf, jadi dijalankan lewat termux-chroot.
  mkdir -p "$HOME/.hp-server" && touch "$HOME/.hp-server/use-chroot"
fi

# Opsional: tombol senter, getar, notifikasi (perlu aplikasi Termux:API juga)
pkg install -y termux-api || echo "termux-api dilewati"

echo "== Membuat kata sandi panel"
python server.py --set-password || exit 1

echo
echo "Selesai. Jalankan server dengan: bash start.sh"
