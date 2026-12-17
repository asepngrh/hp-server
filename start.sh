#!/data/data/com.termux/files/usr/bin/bash
# Jalankan panel + Cloudflare Tunnel. Berhenti dengan Ctrl+C.
cd "$(dirname "$0")" || exit 1
DATA="$HOME/.hp-server"
mkdir -p "$DATA"

command -v termux-wake-lock >/dev/null && termux-wake-lock

python server.py &
SERVER=$!
trap 'kill $SERVER $TUNNEL 2>/dev/null; command -v termux-wake-unlock >/dev/null && termux-wake-unlock' EXIT
sleep 3
kill -0 $SERVER 2>/dev/null || exit 1

PORT=$(python -c 'import json,os;print(json.load(open(os.path.expanduser("~/.hp-server/config.json")))["port"])')

# cloudflared perlu diberi tahu letak sertifikat di Termux (mencegah error x509)
[ -f "$PREFIX/etc/tls/cert.pem" ] && export SSL_CERT_FILE="$PREFIX/etc/tls/cert.pem"

CHROOT=""
[ -f "$DATA/use-chroot" ] && CHROOT="termux-chroot"

if [ -s "$DATA/token" ]; then
  echo "== Mode domain sendiri (named tunnel)"
  TUNNEL_TOKEN="$(cat "$DATA/token")" $CHROOT cloudflared tunnel --no-autoupdate run &
else
  echo "== Mode coba gratis: cari alamat https://....trycloudflare.com di bawah"
  $CHROOT cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" &
fi
TUNNEL=$!

wait $TUNNEL
