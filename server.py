#!/usr/bin/env python3
"""HP Server: panel kontrol ringan untuk HP Android (Termux). Hanya pustaka standar."""
import getpass
import hashlib
import hmac
import json
import os
import platform
import posixpath
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from urllib.parse import parse_qs, quote, urlsplit

APP_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(APP_DIR, "static")
DATA_DIR = os.environ.get("HPS_DATA", os.path.join(os.path.expanduser("~"), ".hp-server"))
CONFIG_PATH = os.path.join(DATA_DIR, "config.json")

SESSION_TTL = 12 * 3600
PBKDF2_ROUNDS = 120000
MAX_OUTPUT = 100 * 1024
CMD_TIMEOUT = 30
MIN_PASSWORD = 10

sessions = {}          # token -> {"exp": waktu, "cwd": folder terminal}
failures = {}          # ip -> [waktu gagal]
lock = threading.Lock()
started = time.time()
config = {}
_cpu_prev = None


# ---------- konfigurasi ----------

def hash_password(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), PBKDF2_ROUNDS).hex()


def save_config(cfg):
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    os.chmod(CONFIG_PATH, 0o600)


def load_config():
    try:
        with open(CONFIG_PATH, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def set_password():
    cfg = load_config()
    password = os.environ.get("HPS_PASSWORD")
    if password is None:
        password = getpass.getpass("Kata sandi baru (min %d karakter): " % MIN_PASSWORD)
        if password != getpass.getpass("Ulangi kata sandi: "):
            sys.exit("Kata sandi tidak sama.")
    if len(password) < MIN_PASSWORD:
        sys.exit("Kata sandi minimal %d karakter." % MIN_PASSWORD)
    cfg["salt"] = secrets.token_hex(16)
    cfg["hash"] = hash_password(password, cfg["salt"])
    cfg.setdefault("port", 8080)
    cfg.setdefault("root", os.path.join(os.path.expanduser("~"), "server-files"))
    cfg.setdefault("terminal", True)
    save_config(cfg)
    print("Kata sandi tersimpan di", CONFIG_PATH)


# ---------- informasi perangkat ----------

def read_text(path):
    try:
        with open(path) as f:
            return f.read().strip()
    except (OSError, UnicodeError):
        return None


def run_quiet(args, timeout=6):
    try:
        out = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout)
        return out.stdout.decode("utf-8", "replace") if out.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def battery_info():
    if shutil.which("termux-battery-status"):
        raw = run_quiet(["termux-battery-status"])
        try:
            d = json.loads(raw)
            return {"percent": d.get("percentage"), "status": d.get("status"), "temp": d.get("temperature")}
        except (TypeError, ValueError):
            pass
    base = "/sys/class/power_supply/battery/"
    cap = read_text(base + "capacity")
    if cap is None or not cap.isdigit():
        return None
    temp = read_text(base + "temp")
    return {
        "percent": int(cap),
        "status": read_text(base + "status"),
        "temp": int(temp) / 10 if temp and temp.lstrip("-").isdigit() else None,
    }


def memory_info():
    raw = read_text("/proc/meminfo")
    if not raw:
        return None
    values = {}
    for line in raw.splitlines():
        key, _, rest = line.partition(":")
        if rest.split():
            values[key] = int(rest.split()[0]) * 1024
    total = values.get("MemTotal")
    if not total:
        return None
    free = values.get("MemAvailable",
                      values.get("MemFree", 0) + values.get("Buffers", 0) + values.get("Cached", 0))
    return {"total": total, "used": total - free}


def cpu_percent():
    global _cpu_prev
    raw = read_text("/proc/stat")
    if not raw:
        return None
    try:
        nums = [int(x) for x in raw.splitlines()[0].split()[1:]]
    except (ValueError, IndexError):
        return None
    idle = nums[3] + (nums[4] if len(nums) > 4 else 0)
    total = sum(nums[:8])
    with lock:
        prev, _cpu_prev = _cpu_prev, (idle, total)
    if not prev or total <= prev[1]:
        return None
    return max(0, min(100, round(100 * (1 - (idle - prev[0]) / (total - prev[1])))))


def stats():
    disk = shutil.disk_usage(config["root"])
    try:
        load = [round(x, 2) for x in os.getloadavg()]
    except (AttributeError, OSError):
        load = None
    uptime = read_text("/proc/uptime")
    return {
        "host": platform.node() or "android",
        "arch": platform.machine(),
        "cpu": cpu_percent(),
        "cores": os.cpu_count(),
        "load": load,
        "memory": memory_info(),
        "disk": {"total": disk.total, "used": disk.used},
        "battery": battery_info(),
        "uptime": float(uptime.split()[0]) if uptime else None,
        "panel_uptime": time.time() - started,
        "terminal": bool(config.get("terminal")),
        "api": bool(shutil.which("termux-toast")),
    }


# ---------- file ----------

def safe_path(rel):
    """Ubah path relatif dari klien menjadi path di dalam folder root."""
    root = os.path.realpath(config["root"])
    clean = posixpath.normpath("/" + (rel or "").replace("\\", "/")).lstrip("/")
    full = os.path.realpath(os.path.join(root, clean))
    if full != root and not full.startswith(root + os.sep):
        raise PermissionError("Di luar folder server")
    return root, full


def list_dir(rel):
    root, full = safe_path(rel)
    items = []
    with os.scandir(full) as entries:
        for e in entries:
            try:
                st = e.stat()
                is_dir = e.is_dir()
            except OSError:
                continue
            items.append({"name": e.name, "dir": is_dir, "size": st.st_size, "mtime": st.st_mtime})
    items.sort(key=lambda i: (not i["dir"], i["name"].lower()))
    path = "" if full == root else os.path.relpath(full, root).replace(os.sep, "/")
    return {"path": path, "items": items}


# ---------- terminal ----------

def run_command(session, command):
    cwd = session["cwd"] if os.path.isdir(session["cwd"]) else config["root"]
    parts = command.strip().split(None, 1)
    if parts and parts[0] == "cd":
        target = os.path.expanduser(parts[1].strip().strip("\"'") if len(parts) > 1 else "~")
        new = os.path.realpath(os.path.join(cwd, target))
        if not os.path.isdir(new):
            return {"output": "cd: folder tidak ditemukan\n", "code": 1, "cwd": cwd}
        session["cwd"] = new
        return {"output": "", "code": 0, "cwd": new}
    posix = os.name == "posix"
    with tempfile.TemporaryFile() as out:
        proc = subprocess.Popen(command, shell=True, cwd=cwd, stdin=subprocess.DEVNULL,
                                stdout=out, stderr=subprocess.STDOUT, start_new_session=posix)
        note = ""
        deadline = time.time() + CMD_TIMEOUT
        while proc.poll() is None:
            too_big = os.fstat(out.fileno()).st_size > 4 * 1024 * 1024
            if time.time() > deadline or too_big:
                note = "\n[dihentikan: %s]\n" % ("keluaran terlalu besar" if too_big else
                                                  "lebih dari %d detik" % CMD_TIMEOUT)
                if posix:
                    os.killpg(proc.pid, signal.SIGKILL)
                else:
                    proc.kill()
                proc.wait()
                break
            time.sleep(0.05)
        size = out.seek(0, os.SEEK_END)
        out.seek(max(0, size - MAX_OUTPUT))
        text = out.read().decode("utf-8", "replace")
    return {"output": text + note, "code": proc.returncode, "cwd": cwd}


# ---------- aksi perangkat (Termux:API) ----------

def device_action(data):
    name = data.get("action")
    text = str(data.get("text") or "")[:500]
    commands = {
        "torch_on": ["termux-torch", "on"],
        "torch_off": ["termux-torch", "off"],
        "vibrate": ["termux-vibrate", "-d", "800", "-f"],
        "toast": ["termux-toast", "--", text],
        "notify": ["termux-notification", "--title", "HP Server", "--content", text],
        "speak": ["termux-tts-speak", "--", text],
    }
    args = commands.get(name)
    if not args:
        return False, "Aksi tidak dikenal"
    if name in ("toast", "notify", "speak") and not text:
        return False, "Isi teks dulu"
    if not shutil.which(args[0]):
        return False, "Termux:API belum terpasang (pkg install termux-api + aplikasi Termux:API)"
    if run_quiet(args, timeout=15) is None:
        return False, "Perintah gagal dijalankan"
    return True, "Terkirim ke HP"


# ---------- HTTP ----------

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "hp-server"
    sys_version = ""
    timeout = 60

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s %s\n" % (time.strftime("%H:%M:%S"), self.client_ip(), fmt % args))

    def client_ip(self):
        headers = getattr(self, "headers", None)
        return (headers and headers.get("CF-Connecting-IP")) or self.client_address[0]

    def common_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")

    def reply(self, status, body, ctype="application/json", headers=()):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.common_headers()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def error(self, status, message):
        # isi request mungkin belum dibaca, jadi koneksi ditutup
        self.close_connection = True
        self.reply(status, {"error": message})

    def session(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except Exception:
            return None, None
        if "hps" not in cookie:
            return None, None
        token = cookie["hps"].value
        with lock:
            s = sessions.get(token)
            if s and s["exp"] > time.time():
                return token, s
            sessions.pop(token, None)
        return None, None

    def cookie(self, value, max_age):
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
        return ("Set-Cookie", "hps=%s; Path=/; HttpOnly; SameSite=Strict; Max-Age=%d%s" % (value, max_age, secure))

    def body_length(self):
        try:
            return max(0, int(self.headers.get("Content-Length", "0")))
        except ValueError:
            return 0

    def read_json(self):
        length = self.body_length()
        if length > 64 * 1024:
            raise ValueError("Permintaan terlalu besar")
        data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        if not isinstance(data, dict):
            raise ValueError("Format salah")
        return data

    def login(self):
        ip = self.client_ip()
        now = time.time()
        with lock:
            recent = [t for t in failures.get(ip, []) if now - t < 900]
            failures[ip] = recent
            total = sum(1 for v in failures.values() for t in v if now - t < 900)
        if len(recent) >= 5 or total >= 50:
            return self.error(429, "Terlalu banyak percobaan. Coba lagi 15 menit lagi.")
        password = str(self.read_json().get("password") or "")[:200]
        if not hmac.compare_digest(hash_password(password, config["salt"]), config["hash"]):
            with lock:
                failures[ip].append(now)
            time.sleep(1)
            return self.error(401, "Kata sandi salah")
        token = secrets.token_urlsafe(32)
        with lock:
            failures.pop(ip, None)
            for k in [k for k, v in sessions.items() if v["exp"] < now]:
                del sessions[k]
            sessions[token] = {"exp": now + SESSION_TTL, "cwd": config["root"]}
        self.reply(200, {"ok": True}, headers=[self.cookie(token, SESSION_TTL)])

    def handle_request(self):
        url = urlsplit(self.path)
        route = url.path
        query = parse_qs(url.query)
        arg = query.get("path", [""])[0]
        method = self.command

        if method == "GET" and route in STATIC:
            name, ctype = STATIC[route]
            with open(os.path.join(STATIC_DIR, name), "rb") as f:
                return self.reply(200, f.read(), ctype)
        # Header khusus: situs lain tidak bisa mengirimnya tanpa izin CORS.
        if method != "GET" and self.headers.get("X-Panel") != "1":
            return self.error(403, "Permintaan ditolak")
        if method == "POST" and route == "/api/login":
            return self.login()

        token, session = self.session()
        if not session:
            return self.error(401, "Silakan masuk")

        if method == "GET" and route == "/api/stats":
            return self.reply(200, stats())
        if method == "GET" and route == "/api/files":
            return self.reply(200, list_dir(arg))
        if method == "GET" and route == "/api/download":
            return self.download(arg)
        if method == "PUT" and route == "/api/upload":
            return self.upload(arg)
        if method == "POST" and route == "/api/logout":
            with lock:
                sessions.pop(token, None)
            return self.reply(200, {"ok": True}, headers=[self.cookie("", 0)])
        if method == "POST" and route == "/api/mkdir":
            _, full = safe_path(str(self.read_json().get("path") or ""))
            os.mkdir(full)
            return self.reply(200, {"ok": True})
        if method == "POST" and route == "/api/delete":
            root, full = safe_path(str(self.read_json().get("path") or ""))
            if full == root:
                return self.error(400, "Folder utama tidak bisa dihapus")
            if os.path.isdir(full):
                os.rmdir(full)
            else:
                os.remove(full)
            return self.reply(200, {"ok": True})
        if method == "POST" and route == "/api/exec":
            if not config.get("terminal"):
                return self.error(403, "Terminal dimatikan di konfigurasi")
            command = str(self.read_json().get("command") or "")[:4000]
            return self.reply(200, run_command(session, command))
        if method == "POST" and route == "/api/action":
            ok, message = device_action(self.read_json())
            return self.reply(200 if ok else 400, {"ok": ok} if ok else {"error": message})
        return self.error(404, "Tidak ditemukan")

    def download(self, rel):
        _, full = safe_path(rel)
        if not os.path.isfile(full):
            return self.error(404, "File tidak ditemukan")
        with open(full, "rb") as f:
            self.send_response(200)
            self.common_headers()
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(os.fstat(f.fileno()).st_size))
            self.send_header("Content-Disposition",
                             "attachment; filename*=UTF-8''" + quote(os.path.basename(full)))
            self.end_headers()
            shutil.copyfileobj(f, self.wfile, 64 * 1024)

    def upload(self, rel):
        root, full = safe_path(rel)
        if full == root or os.path.isdir(full):
            return self.error(400, "Nama file tidak valid")
        remaining = self.body_length()
        if remaining > shutil.disk_usage(root).free - 200 * 1024 * 1024:
            return self.error(413, "Penyimpanan tidak cukup (disisakan 200 MB)")
        tmp = full + ".%s.part" % secrets.token_hex(4)
        try:
            with open(tmp, "wb") as f:
                while remaining:
                    chunk = self.rfile.read(min(remaining, 64 * 1024))
                    if not chunk:
                        raise ConnectionError("Unggahan terputus")
                    f.write(chunk)
                    remaining -= len(chunk)
            os.replace(tmp, full)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        self.reply(200, {"ok": True})

    def safe_handle(self):
        try:
            self.handle_request()
        except (BrokenPipeError, ConnectionError):
            self.close_connection = True
        except PermissionError as e:
            self.error(403, str(e) if not e.errno else "Izin ditolak")
        except FileNotFoundError:
            self.error(404, "Tidak ditemukan")
        except FileExistsError:
            self.error(409, "Nama sudah dipakai")
        except ValueError as e:
            self.error(400, str(e))
        except OSError as e:
            self.error(400, e.strerror or "Operasi gagal")

    do_GET = do_POST = do_PUT = safe_handle


class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True


def main():
    if "--set-password" in sys.argv:
        return set_password()
    config.update(load_config())
    if "hash" not in config:
        sys.exit("Belum ada kata sandi. Jalankan: python server.py --set-password")
    os.makedirs(config["root"], exist_ok=True)
    cpu_percent()
    # Hanya localhost: akses dari luar wajib lewat Cloudflare Tunnel.
    server = Server(("127.0.0.1", int(config.get("port", 8080))), Handler)
    print("Panel jalan di http://127.0.0.1:%d" % server.server_port, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
