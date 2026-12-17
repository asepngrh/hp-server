// ES2017, tanpa library, agar tetap jalan di browser lama.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const cpuHistory = [];
  let currentPath = "";
  let timer = null;
  let toastTimer = null;

  function toast(message) {
    $("toast").textContent = message;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
  }

  async function api(url, options) {
    const opts = Object.assign({ credentials: "same-origin" }, options);
    opts.headers = Object.assign({ "X-Panel": "1" }, opts.headers);
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== "/api/login") showLogin();
    if (!res.ok) throw new Error(data.error || "Gagal (" + res.status + ")");
    return data;
  }
  const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });

  function showLogin() {
    clearTimeout(timer);
    $("app").hidden = true;
    $("login").hidden = false;
    $("password").focus();
  }

  function showApp(stats) {
    $("login").hidden = true;
    $("app").hidden = false;
    render(stats);
    schedule();
  }

  // ---------- status ----------
  function size(bytes) {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
    return (i ? bytes.toFixed(1) : bytes) + " " + units[i];
  }
  function duration(s) {
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return (d ? d + "h " : "") + (d || h ? h + "j " : "") + m + "m";
  }
  function meter(prefix, info) {
    if (!info) { $(prefix + "Val").textContent = "–"; $(prefix + "Sub").textContent = "Tidak bisa dibaca di HP ini"; return null; }
    const pct = Math.round(info.used / info.total * 100);
    $(prefix + "Val").textContent = pct + "%";
    $(prefix + "Bar").value = pct;
    $(prefix + "Bar").className = pct >= 90 ? "bad" : pct >= 75 ? "mid" : "";
    $(prefix + "Sub").textContent = size(info.total - info.used) + " kosong dari " + size(info.total);
    return pct;
  }

  function rows(id, list) {
    const box = $(id);
    box.textContent = "";
    list.filter((r) => r[1] !== null && r[1] !== undefined && r[1] !== "").forEach((r) => {
      box.append(el("dt", { textContent: r[0] }), el("dd", { textContent: r[1] }));
    });
    if (!box.children.length) box.append(el("dt", { textContent: "Tidak ada data yang bisa dibaca" }));
  }

  const STATUS = { CHARGING: "Sedang mengisi", DISCHARGING: "Memakai baterai", FULL: "Penuh", NOT_CHARGING: "Tidak mengisi" };
  const HEALTH = { GOOD: "Baik", OVERHEAT: "Terlalu panas", DEAD: "Rusak", OVER_VOLTAGE: "Tegangan berlebih", COLD: "Terlalu dingin" };
  const PLUG = { PLUGGED_AC: "Charger", PLUGGED_USB: "USB", PLUGGED_WIRELESS: "Nirkabel", UNPLUGGED: "Tidak dicolok" };
  const key = (v) => String(v || "").toUpperCase().replace(/ /g, "_");

  function render(s) {
    const d = s.device || {};
    const name = [d.brand, d.model].filter(Boolean).join(" ") || s.host;
    $("host").textContent = name;
    $("arch").textContent = d.android ? "Android " + d.android : s.arch;
    document.querySelector("header .lamp").classList.remove("off");

    const b = s.battery || {};
    const has = b.percent != null;
    $("batPct").textContent = has ? b.percent + "%" : "–";
    $("batFill").style.height = (has ? b.percent : 0) + "%";
    $("batFill").classList.toggle("low", has && b.percent < 20);
    $("batInfo").textContent = has ? (STATUS[key(b.status)] || "Baterai") : "Baterai tidak terbaca";
    rows("batRows", [
      ["Suhu", b.temp != null ? Math.round(b.temp * 10) / 10 + " °C" : null],
      ["Kesehatan", HEALTH[key(b.health)] || null],
      ["Sumber daya", PLUG[key(b.plugged)] || null],
      ["Arus", b.current_ma != null ? b.current_ma + " mA" : null],
      ["Tegangan", b.voltage != null ? b.voltage + " V" : null],
      ["Jenis", b.technology]
    ]);

    $("panelUp").textContent = duration(s.panel_uptime);
    $("sysUp").textContent = s.uptime != null ? duration(s.uptime) : "–";

    $("cpuVal").textContent = s.cpu != null ? s.cpu + "%" : "–";
    if (s.cpu != null) {
      cpuHistory.push(s.cpu);
      if (cpuHistory.length > 60) cpuHistory.shift();
      document.querySelector("#cpuChart polyline").setAttribute("points",
        cpuHistory.map((v, i) => (300 - (cpuHistory.length - 1 - i) * 300 / 59) + "," + (58 - v * 0.56)).join(" "));
    }
    $("cpuSub").textContent = s.cores + " inti" + (s.load ? " · beban " + s.load.join(" / ") : "");
    const ram = meter("ram", s.memory);
    const disk = meter("disk", s.disk);

    rows("deviceRows", [
      ["Merek", d.brand], ["Model", d.model], ["Versi Android", d.android], ["Patch keamanan", d.patch],
      ["Chipset", d.chipset], ["Arsitektur", s.arch], ["Kernel", d.kernel], ["Nama host", s.host]
    ]);
    health(b, ram, disk);
    $("apiNote").hidden = s.api;
    document.querySelector('nav [data-tab="term"]').hidden = !s.terminal;
  }

  // Ringkasan kondisi dengan bahasa sehari-hari.
  function health(b, ram, disk) {
    const issues = [];
    let worst = 0;
    const add = (level, text) => { worst = Math.max(worst, level); issues.push(text); };
    const state = key(b.health);
    if (state && state !== "GOOD" && state !== "UNKNOWN") add(2, "Baterai: " + (HEALTH[state] || state) + ". Periksa apakah menggembung.");
    if (b.temp >= 45) add(2, "Baterai sangat panas. Cabut charger dan pindahkan ke tempat sejuk.");
    else if (b.temp >= 40) add(1, "Baterai mulai hangat. Pastikan sirkulasi udaranya lancar.");
    if (b.percent != null && b.percent < 20 && key(b.status) !== "CHARGING") add(2, "Baterai hampir habis. Sambungkan charger.");
    if (ram >= 90) add(1, "RAM hampir penuh. Tutup aplikasi lain di HP.");
    if (disk >= 90) add(2, "Penyimpanan hampir penuh. Hapus file yang tidak perlu.");
    const known = b.percent != null || ram !== null;
    $("health").className = "health level" + worst;
    $("healthTitle").textContent = worst === 2 ? "Perlu tindakan" : worst === 1 ? "Perlu diperhatikan" : "HP dalam kondisi baik";
    $("healthText").textContent = issues.join(" ") || (known ? "Tidak ada masalah yang terdeteksi." : "Sebagian sensor tidak terbaca di perangkat ini.");
  }

  // ---------- jaringan ----------
  let lastTraffic = null;
  let netBusy = false;

  function signal(dbm, strong, fair) {
    if (dbm == null || dbm < -150 || dbm >= 0) return { bars: 0, text: "Tidak terbaca" };
    if (dbm >= strong) return { bars: 4, text: "Kuat" };
    if (dbm >= fair) return { bars: 3, text: "Cukup" };
    return { bars: dbm >= fair - 10 ? 2 : 1, text: "Lemah" };
  }
  function bars(id, info, dbm) {
    $(id).querySelectorAll("i").forEach((bar, i) => bar.classList.toggle("on", i < info.bars));
    $(id + "Text").textContent = info.text + (info.bars ? " (" + dbm + " dBm)" : "");
  }

  function renderNetwork(n) {
    const online = n.latency != null;
    $("netState").textContent = online ? "Terhubung ke internet" : "Internet tidak terjangkau";
    $("netPing").textContent = online ? "Respons " + n.latency + " ms" : "Periksa Wi-Fi atau data seluler";
    $("netCard").className = "health " + (online ? "level0" : "level2");

    const pub = n.public || {};
    $("localIp").textContent = n.local_ip || "–";
    $("publicIp").textContent = pub.ip || "–";

    const w = n.wifi;
    bars("wifiBars", w ? signal(w.rssi, -60, -72) : { bars: 0, text: "Tidak terhubung" }, w && w.rssi);
    rows("wifiRows", w ? [
      ["Nama Wi-Fi", w.ssid || "Tersembunyi (izinkan Lokasi)"],
      ["Kecepatan tautan", w.speed > 0 ? w.speed + " Mbps" : null],
      ["Pita", w.frequency > 0 ? (w.frequency > 4000 ? "5 GHz" : "2,4 GHz") : null],
      ["IP Wi-Fi", w.ip]
    ] : []);

    const c = n.cellular;
    bars("cellBars", c ? signal(c.dbm, -85, -105) : { bars: 0, text: "Tidak terbaca" }, c && c.dbm);
    rows("cellRows", c ? [
      ["Operator", c.operator], ["Jenis jaringan", c.type ? String(c.type).toUpperCase() : null],
      ["Data seluler", c.data ? (c.data === "connected" ? "Aktif" : "Tidak aktif") : null],
      ["SIM", c.sim === "ready" ? "Siap" : c.sim === "absent" ? "Tidak ada" : c.sim],
      ["Roaming", c.roaming == null ? null : c.roaming ? "Ya" : "Tidak"]
    ] : []);

    let down = null, up = null;
    if (n.traffic && lastTraffic) {
      const dt = n.time - lastTraffic.time;
      if (dt > 0) {
        down = size(Math.max(0, Math.round((n.traffic.rx - lastTraffic.rx) / dt))) + "/dtk";
        up = size(Math.max(0, Math.round((n.traffic.tx - lastTraffic.tx) / dt))) + "/dtk";
      }
    }
    if (n.traffic) lastTraffic = { rx: n.traffic.rx, tx: n.traffic.tx, time: n.time };
    rows("netRows", [
      ["Unduh sekarang", down], ["Unggah sekarang", up],
      ["Total diterima", n.traffic ? size(n.traffic.rx) : null],
      ["Total terkirim", n.traffic ? size(n.traffic.tx) : null],
      ["Negara IP publik", pub.country], ["Server Cloudflare terdekat", pub.edge]
    ].concat((n.interfaces || []).map((i) => ["Antarmuka " + i.name, i.ip])));
    $("netNote").hidden = n.api;
  }

  async function loadNetwork() {
    if (netBusy) return;
    netBusy = true;
    try { renderNetwork(await api("/api/network")); }
    catch (e) { toast(e.message); }
    netBusy = false;
  }

  document.querySelectorAll("[data-copy]").forEach((button) => {
    button.onclick = () => {
      const text = $(button.dataset.copy).textContent;
      if (text === "–") return;
      if (!navigator.clipboard) { toast("Salin manual: " + text); return; }
      navigator.clipboard.writeText(text).then(() => toast("Disalin: " + text), () => toast("Salin manual: " + text));
    };
  });

  // ---------- tema ----------
  let theme = null;
  try { theme = localStorage.getItem("hps-theme"); } catch (e) { /* mode privat */ }
  if (theme) document.documentElement.dataset.theme = theme;
  $("themeBtn").onclick = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("hps-theme", root.dataset.theme); } catch (e) { /* abaikan */ }
  };

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      // jangan membebani HP saat tab tidak dilihat
      if (!document.hidden && !$("tab-net").hidden) await loadNetwork();
      if (!document.hidden && !$("tab-status").hidden) {
        try { render(await api("/api/stats")); }
        catch (e) { document.querySelector("header .lamp").classList.add("off"); }
      }
      if (!$("app").hidden) schedule();
    }, 3000);
  }

  // ---------- file ----------
  const join = (dir, name) => (dir ? dir + "/" : "") + name;

  function el(tag, props) {
    return Object.assign(document.createElement(tag), props);
  }

  async function loadFiles(path) {
    try {
      const data = await api("/api/files?path=" + encodeURIComponent(path));
      currentPath = data.path;
      const crumbs = $("crumbs");
      crumbs.textContent = "";
      const parts = currentPath ? currentPath.split("/") : [];
      ["Beranda"].concat(parts).forEach((name, i) => {
        if (i) crumbs.append("/");
        crumbs.append(el("button", { textContent: name, onclick: () => loadFiles(parts.slice(0, i).join("/")) }));
      });

      const list = $("fileList");
      list.textContent = "";
      if (!data.items.length) list.append(el("li", { className: "note", textContent: "Folder ini kosong. Tekan Unggah untuk menambah file." }));
      data.items.forEach((item) => {
        const full = join(currentPath, item.name);
        const li = el("li");
        const name = el("button", { className: "name" + (item.dir ? " dir" : "") });
        name.append(el("span", { textContent: item.name + (item.dir ? "/" : "") }));
        name.append(el("small", { textContent: (item.dir ? "Folder" : size(item.size)) + " · " + new Date(item.mtime * 1000).toLocaleDateString("id-ID") }));
        name.onclick = () => {
          if (item.dir) loadFiles(full);
          else location.href = "/api/download?path=" + encodeURIComponent(full);
        };
        const del = el("button", { className: "del", textContent: "Hapus" });
        del.onclick = async () => {
          if (!confirm("Hapus permanen “" + item.name + "”?")) return;
          try { await post("/api/delete", { path: full }); loadFiles(currentPath); }
          catch (e) { toast(e.message); }
        };
        li.append(name, del);
        list.append(li);
      });
    } catch (e) { toast(e.message); }
  }

  $("newFolder").onclick = async () => {
    const name = prompt("Nama folder baru");
    if (!name) return;
    try { await post("/api/mkdir", { path: join(currentPath, name) }); loadFiles(currentPath); }
    catch (e) { toast(e.message); }
  };

  $("upload").onchange = async (event) => {
    const files = Array.from(event.target.files);
    const dir = currentPath;
    let ok = 0;
    for (const file of files) {
      $("uploadStatus").textContent = "Mengunggah " + file.name + " (" + size(file.size) + ")…";
      try {
        await api("/api/upload?path=" + encodeURIComponent(join(dir, file.name)), { method: "PUT", body: file });
        ok++;
      } catch (e) { toast(file.name + ": " + e.message); }
    }
    $("uploadStatus").textContent = ok + " dari " + files.length + " file terunggah.";
    event.target.value = "";
    loadFiles(currentPath);
  };

  // ---------- terminal ----------
  const history = [];
  let historyIndex = 0;

  function print(text) {
    const out = $("output");
    out.textContent = (out.textContent + text).slice(-200000);
    out.scrollTop = out.scrollHeight;
  }

  $("termForm").onsubmit = async (event) => {
    event.preventDefault();
    const input = $("command");
    const command = input.value.trim();
    if (!command) return;
    if (command === "clear") { $("output").textContent = ""; input.value = ""; return; }
    history.push(command);
    historyIndex = history.length;
    input.value = "";
    print("$ " + command + "\n");
    try {
      const r = await post("/api/exec", { command: command });
      print(r.output + (r.output && !r.output.endsWith("\n") ? "\n" : "") + (r.code ? "[kode keluar " + r.code + "]\n" : ""));
      $("cwd").textContent = r.cwd + " $";
    } catch (e) { print(e.message + "\n"); }
  };

  $("command").onkeydown = (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    historyIndex = Math.max(0, Math.min(history.length, historyIndex + (event.key === "ArrowUp" ? -1 : 1)));
    $("command").value = history[historyIndex] || "";
  };

  // ---------- kontrol, menu, masuk ----------
  document.querySelectorAll("[data-action]").forEach((button) => {
    button.onclick = async () => {
      try {
        await post("/api/action", { action: button.dataset.action, text: $("message").value.trim() });
        toast("Terkirim ke HP");
      } catch (e) { toast(e.message); }
    };
  });

  document.querySelectorAll("nav button").forEach((button) => {
    button.onclick = () => {
      document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b === button));
      ["status", "net", "files", "term", "control"].forEach((t) => { $("tab-" + t).hidden = t !== button.dataset.tab; });
      if (button.dataset.tab === "files") loadFiles(currentPath);
      if (button.dataset.tab === "net") loadNetwork();
      window.scrollTo(0, 0);
    };
  });

  $("loginForm").onsubmit = async (event) => {
    event.preventDefault();
    $("loginError").textContent = "";
    try {
      await post("/api/login", { password: $("password").value });
      $("password").value = "";
      showApp(await api("/api/stats"));
    } catch (e) { $("loginError").textContent = e.message; }
  };

  $("logout").onclick = async () => {
    try { await post("/api/logout"); } catch (e) { /* sesi sudah habis */ }
    showLogin();
  };

  api("/api/stats").then(showApp, showLogin);
})();
