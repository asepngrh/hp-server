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
    if (!info) { $(prefix + "Val").textContent = "–"; $(prefix + "Sub").textContent = "Tidak bisa dibaca di HP ini"; return; }
    const pct = Math.round(info.used / info.total * 100);
    $(prefix + "Val").textContent = pct + "%";
    $(prefix + "Bar").value = pct;
    $(prefix + "Sub").textContent = size(info.used) + " terpakai dari " + size(info.total);
  }

  function render(s) {
    $("host").textContent = s.host;
    $("arch").textContent = s.arch;
    document.querySelector("header .lamp").classList.remove("off");

    const b = s.battery;
    const fill = $("batFill");
    if (b && b.percent != null) {
      $("batPct").textContent = b.percent + "%";
      fill.style.height = b.percent + "%";
      fill.classList.toggle("low", b.percent < 20);
      const status = { CHARGING: "Mengisi daya", DISCHARGING: "Tidak mengisi", FULL: "Penuh", NOT_CHARGING: "Tidak mengisi" };
      const key = String(b.status || "").toUpperCase().replace(/ /g, "_");
      $("batInfo").textContent = (status[key] || "Baterai") + (b.temp != null ? " · " + Math.round(b.temp) + "°C" : "");
    } else {
      $("batInfo").textContent = "Baterai tidak terbaca";
    }
    const hot = b && b.temp != null && b.temp >= 42;
    $("warn").hidden = !hot;
    if (hot) $("warn").textContent = "Baterai panas. Cabut charger, pindahkan ke tempat sejuk, dan periksa apakah baterai menggembung.";

    $("panelUp").textContent = duration(s.panel_uptime);
    $("sysUp").textContent = s.uptime != null ? "HP menyala " + duration(s.uptime) : "";

    $("cpuVal").textContent = s.cpu != null ? s.cpu + "%" : "–";
    if (s.cpu != null) {
      cpuHistory.push(s.cpu);
      if (cpuHistory.length > 60) cpuHistory.shift();
      document.querySelector("#cpuChart polyline").setAttribute("points",
        cpuHistory.map((v, i) => (300 - (cpuHistory.length - 1 - i) * 300 / 59) + "," + (58 - v * 0.56)).join(" "));
    }
    $("cpuSub").textContent = s.cores + " inti" + (s.load ? " · beban " + s.load.join(" / ") : "");
    meter("ram", s.memory);
    meter("disk", s.disk);
    $("apiNote").hidden = s.api;
    document.querySelector('nav [data-tab="term"]').hidden = !s.terminal;
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      // jangan membebani HP saat tab tidak dilihat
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
      ["status", "files", "term", "control"].forEach((t) => { $("tab-" + t).hidden = t !== button.dataset.tab; });
      if (button.dataset.tab === "files") loadFiles(currentPath);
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
