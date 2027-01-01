/* =====================================================================
   Jacob's Bookmarks & Notes — Front End
   Passcodes are NEVER stored here; they are verified by the Worker.
   ===================================================================== */

const API_BASE = "https://jacobs-bookmarks.jacobseekstruth.workers.dev";
const SESSION_KEY = "jacobsBookmarksSession";
const DARK_MODE_KEY = "mainMenuDarkMode";
const HEALING_MIN_SLOTS = 20;
const HEALING_MAX_ITEMS = 50;

function getApiBase() {
  if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
    const override = new URLSearchParams(location.search).get("api");
    if (override) return override.replace(/\/+$/, "");
  }
  return API_BASE;
}

function getSavePopupUrl() {
  const base = new URL("../private/save.html", location.href);
  if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
    const override = new URLSearchParams(location.search).get("api");
    if (override) base.searchParams.set("api", override);
  }
  return base.href;
}

// ---------- State ----------
const state = {
  tab: "bookmarks",
  token: sessionStorage.getItem(SESSION_KEY) || "",
  backendOnline: false,
  bookmarks: [],
  notes: [],
  healing: [],
  healingTrash: [],
  healingView: "healing-hands",
  bmFilter: { starredOnly: false, label: "", search: "", sort: "order" },
  noteFilter: { starredOnly: false, category: "", search: "", sort: "order" },
  readerItem: null, // { type: 'bookmark' | 'note', id }
  pendingDelete: null, // { type: 'bookmark' | 'note', id, title }
  lockCountdownTimer: null,
};

// ---------- DOM Helpers ----------
const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === "class") node.className = v;
    else if (k === "dataset") {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2), v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function showToast(msg) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { toast.hidden = true; }, 2600);
}

function formatChicagoTime(isoStr) {
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(d);
  } catch {
    return isoStr || "";
  }
}

// ---------- API Client ----------
async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (state.token && !options.noAuth) {
    headers["Authorization"] = "Bearer " + state.token;
  }
  const res = await fetch(getApiBase() + path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !options.noAuth) {
    clearSession();
    showLockGate("Your session expired. Please enter your passcode again.");
  }
  return { ok: res.ok, status: res.status, data };
}

function clearSession() {
  state.token = "";
  sessionStorage.removeItem(SESSION_KEY);
  $("lockMenuBtn").hidden = true;
  $("healingTrashMenuBtn").hidden = true;
}

// ---------- Theme & Menu ----------
function applyDarkMode(isDark) {
  document.body.classList.toggle("dark-mode", isDark);
  const btn = $("themeToggleBtn");
  btn.querySelector(".tt-icon").innerHTML = isDark ? "&#9728;" : "&#9790;";
  btn.querySelector(".tt-label").textContent = isDark ? "Light" : "Night";
  updateThemeColorMeta();
}

function updateThemeColorMeta() {
  const meta = $("themeColorMeta");
  if (!meta) return;
  const isDark = document.body.classList.contains("dark-mode");
  if (state.tab === "notes") {
    meta.setAttribute("content", isDark ? "#1F1908" : "#EAB308");
  } else if (state.tab === "healing") {
    meta.setAttribute("content", isDark ? "#1E0B42" : "#5B21B6");
  } else {
    meta.setAttribute("content", isDark ? "#09090B" : "#18181B");
  }
}

function setupMenuAndTheme() {
  const savedDark = localStorage.getItem(DARK_MODE_KEY) === "true";
  applyDarkMode(savedDark);

  const menuBtn = $("menuBtn");
  const menuPanel = $("menuPanel");
  const closeMenu = () => {
    menuPanel.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
  };

  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = menuPanel.hidden;
    menuPanel.hidden = !opening;
    menuBtn.setAttribute("aria-expanded", String(opening));
  });
  $("menuCloseBtn").addEventListener("click", closeMenu);
  document.addEventListener("click", (e) => {
    if (!menuPanel.hidden && !menuPanel.contains(e.target) && !menuBtn.contains(e.target)) {
      closeMenu();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
      if (!$("confirmOverlay").hidden) closeConfirm();
      else if (!$("editBmOverlay").hidden) $("editBmOverlay").hidden = true;
      else if (!$("readerOverlay").hidden) closeReader();
    }
  });

  $("themeToggleBtn").addEventListener("click", () => {
    const next = !document.body.classList.contains("dark-mode");
    localStorage.setItem(DARK_MODE_KEY, String(next));
    applyDarkMode(next);
  });

  $("lockMenuBtn").addEventListener("click", async () => {
    closeMenu();
    const locking = apiRequest("/api/lock", { method: "POST", keepalive: true });
    // Hide and erase private content immediately, before the network request finishes.
    clearSession();
    closeReader();
    showLockGate("Locked.");
    try { await locking; } catch { /* ignore */ }
  });
}

// ---------- Tabs ----------
function detectInitialTab() {
  const h = location.hash || "";
  if (h === "#healing") return "healing";
  if (h === "#notes" || h.startsWith("#note/")) return "notes";
  if (h === "#bookmarks" || h.startsWith("#bookmark/")) return "bookmarks";
  const m = location.pathname.toLowerCase().match(/\/(bookmarks|notes|healing)(\/(?:index\.html)?)?$/);
  if (m) return m[1];
  if (["bookmarks", "notes", "healing"].includes(window.__INITIAL_TAB__)) return window.__INITIAL_TAB__;
  return "notes";
}

function setActiveTab(tabName, updateUrl = true) {
  const normalized = tabName === "notes" ? "notes" : tabName === "healing" ? "healing" : "bookmarks";
  state.tab = normalized;
  document.body.dataset.tab = normalized;

  const isBm = normalized === "bookmarks";
  const isNotes = normalized === "notes";
  const isHealing = normalized === "healing";

  $("tabBookmarksBtn").classList.toggle("active", isBm);
  $("tabBookmarksBtn").setAttribute("aria-selected", String(isBm));
  $("tabNotesBtn").classList.toggle("active", isNotes);
  $("tabNotesBtn").setAttribute("aria-selected", String(isNotes));
  $("tabHealingBtn").classList.toggle("active", isHealing);
  $("tabHealingBtn").setAttribute("aria-selected", String(isHealing));
  for (const id of ["tabNotesBtn", "tabBookmarksBtn", "tabHealingBtn"]) {
    if ($(id).classList.contains("active")) $(id).setAttribute("aria-current", "page");
    else $(id).removeAttribute("aria-current");
  }

  const copy = {
    bookmarks: {
      brand: "Bookmarks",
      title: "Bookmarks",
      docTitle: "Bookmarks – Jacob’s Hub",
      sub: "Save pages, highlights, and search findings from any computer for quick reference later.",
    },
    notes: {
      brand: "Notes",
      title: "Notes",
      docTitle: "Notes – Jacob’s Hub",
      sub: "Private study notes organized by your own categories, stars, and custom order.",
    },
    healing: {
      brand: "Healing",
      title: "Jacob’s Healing",
      docTitle: "Healing – Jacob’s Hub",
      sub: "Rapid-cycling visualization tracker for your 20+ dream desires and outcomes.",
    },
  }[normalized];

  $("brandSection").textContent = copy.brand;
  $("heroTitle").textContent = copy.title;
  $("heroSub").textContent = copy.sub;
  document.title = copy.docTitle;

  $("bookmarksPanel").hidden = !isBm;
  $("notesPanel").hidden = !isNotes;
  $("healingPanel").hidden = !isHealing;
  updateThemeColorMeta();

  if (updateUrl && !location.hash.startsWith("#bookmark/") && !location.hash.startsWith("#note/")) {
    const pathMatch = location.pathname.match(/^(.*)\/(bookmarks|notes|healing)(\/(?:index\.html)?)?$/i);
    if (pathMatch) {
      const targetPath = pathMatch[1] + "/" + normalized + "/" + location.search;
      if (location.pathname + location.search !== targetPath) {
        history.replaceState(null, "", targetPath);
      }
    } else {
      const targetHash = "#" + normalized;
      if (location.hash !== targetHash) {
        history.replaceState(null, "", targetHash);
      }
    }
  }
}

function handleHashNavigation() {
  const h = location.hash || "";
  if (h === "#healing") {
    setActiveTab("healing", false);
  } else if (h === "#notes" || h.startsWith("#note/")) {
    setActiveTab("notes", false);
  } else if (h === "#bookmarks" || h.startsWith("#bookmark/")) {
    setActiveTab("bookmarks", false);
  }
  if (state.token) {
    if (h.startsWith("#bookmark/")) {
      const id = h.slice("#bookmark/".length);
      if (state.bookmarks.some((b) => b.id === id)) openReader("bookmark", id, false);
    } else if (h.startsWith("#note/")) {
      const id = h.slice("#note/".length);
      if (state.notes.some((n) => n.id === id)) openReader("note", id, false);
    } else if (!$("readerOverlay").hidden) {
      $("readerOverlay").hidden = true;
      state.readerItem = null;
    }
  }
}

// ---------- Startup & Unlock ----------
function showOfflineState() {
  $("offlineBanner").hidden = false;
  $("lockGate").hidden = true;
  $("appShell").hidden = true;
  $("lockMenuBtn").hidden = true;
  $("healingTrashMenuBtn").hidden = true;
}

function clearPrivateContent() {
  state.bookmarks = [];
  state.notes = [];
  state.healing = [];
  state.healingTrash = [];
  state.readerItem = null;
  state.pendingDelete = null;
  for (const id of ["bmList", "noteList", "healingHandsList", "healingQuickList", "healingTrashList",
    "readerTitle", "readerMeta", "readerTags", "readerBody", "readerNoteText", "readerUrlHint",
    "confirmText", "toast"]) {
    const node = $(id);
    if (node) node.textContent = "";
  }
  for (const node of document.querySelectorAll(".modal-overlay")) node.hidden = true;
  for (const form of document.querySelectorAll("#appShell form, .modal-overlay form")) {
    form.reset();
    for (const input of form.querySelectorAll("input, textarea")) input.value = "";
  }
  for (const id of ["quickSaveCard", "noteFormCard", "bookmarkletCard"]) {
    if ($(id)) $(id).hidden = true;
  }
  // Clear the saved reader link.
  for (const id of ["readerLinkBtn"]) {
    if ($(id)) $(id).removeAttribute("href");
  }
}

function showLockGate(message = "") {
  if (!state.token) clearPrivateContent();
  $("offlineBanner").hidden = true;
  $("lockGate").hidden = false;
  $("appShell").hidden = true;
  $("lockMenuBtn").hidden = true;
  $("healingTrashMenuBtn").hidden = true;
  $("unlockMsg").textContent = message;
  $("unlockCodeInput").value = "";
  setTimeout(() => $("unlockCodeInput").focus(), 40);
}

function startLockCountdown(seconds) {
  clearInterval(state.lockCountdownTimer);
  let remaining = seconds;
  const render = () => {
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    $("unlockMsg").textContent = `Locked out after too many wrong tries. Try again in ${mins}m ${String(secs).padStart(2, "0")}s.`;
  };
  render();
  state.lockCountdownTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(state.lockCountdownTimer);
      $("unlockMsg").textContent = "You can try unlocking again now.";
    } else {
      render();
    }
  }, 1000);
}

async function checkBackendAndBoot() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(getApiBase() + "/api/health", { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error("Unhealthy");
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error("Bad health payload");
    state.backendOnline = true;
  } catch {
    state.backendOnline = false;
    showOfflineState();
    return;
  }

  if (state.token) {
    const loaded = await loadAllData();
    if (loaded) {
      showAppShell();
      return;
    }
  }
  showLockGate();
}

async function loadAllData() {
  const [bmRes, noteRes, healRes] = await Promise.all([
    apiRequest("/api/bookmarks"),
    apiRequest("/api/notes"),
    apiRequest("/api/healing"),
  ]);
  if (!bmRes.ok || !noteRes.ok || !healRes.ok) return false;
  state.bookmarks = bmRes.data.bookmarks || [];
  state.notes = noteRes.data.notes || [];
  state.healing = healRes.data.items || [];
  state.healingTrash = healRes.data.trash || [];
  renderBookmarks();
  renderNotes();
  renderHealing();
  return true;
}

function showAppShell() {
  $("offlineBanner").hidden = true;
  $("lockGate").hidden = true;
  $("appShell").hidden = false;
  $("lockMenuBtn").hidden = false;
  $("healingTrashMenuBtn").hidden = false;
  updateHealingTrashBadge();
  setupBookmarkletCode();
  handleHashNavigation();
}

// ---------- Bookmarklet Builder (Shadow DOM + CSP Fallback) ----------
function buildBookmarkletHref() {
  const apiSaveUrl = getApiBase() + "/api/bookmarklet/save";
  const popupUrl = getSavePopupUrl();

  const fnSrc = function (API_SAVE_URL, POPUP_URL) {
    try {
      const sel = (window.getSelection ? window.getSelection().toString() : "").trim();
      let text = sel;
      if (!text) {
        const root = document.querySelector("article, main, [role=main]") || document.body;
        text = (root && root.innerText ? root.innerText : "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 40000);
      }
      const pageTitle = (document.title || "Saved Page").trim();
      const pageUrl = location.href;

      const openFallback = function (t, u, c) {
        const p = new URLSearchParams();
        p.set("title", t.slice(0, 300));
        p.set("url", u.slice(0, 2048));
        p.set("content", c.slice(0, 6000));
        window.open(POPUP_URL + "#" + p.toString(), "jacobsSaveWin", "width=520,height=680,resizable=yes,scrollbars=yes");
      };

      const old = document.getElementById("__jacobs_bm_host__");
      if (old) old.remove();

      const host = document.createElement("div");
      host.id = "__jacobs_bm_host__";
      host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(24,19,6,0.62);padding:12px;";
      const shadow = host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent =
        "*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;}" +
        ".box{width:100%;max-width:480px;max-height:92vh;overflow:auto;background:#FFFFFF;color:#18181B;border:2px solid #27272A;border-radius:16px;box-shadow:0 20px 55px rgba(0,0,0,0.42);}" +
        ".head{display:flex;align-items:center;justify-content:space-between;background:linear-gradient(160deg,#27272A,#18181B);padding:12px 16px;font-weight:800;font-size:16px;color:#FAFAFA;}" +
        ".x{border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.12);color:#FAFAFA;border-radius:8px;width:30px;height:30px;font-size:20px;line-height:1;cursor:pointer;}" +
        "form{padding:14px 16px;display:flex;flex-direction:column;gap:10px;}" +
        "label{display:block;font-size:12px;font-weight:700;margin-bottom:3px;color:#3F3F46;}" +
        "input,textarea{width:100%;padding:8px 10px;border-radius:9px;border:1.5px solid #D4D4D8;background:#FAFAFA;color:#18181B;font-size:14px;}" +
        "textarea{resize:vertical;}" +
        ".row{display:flex;gap:8px;flex-wrap:wrap;}" +
        ".btn{min-height:40px;padding:8px 14px;border-radius:9px;border:1.5px solid #18181B;background:#18181B;color:#FAFAFA;font-weight:700;font-size:14px;cursor:pointer;}" +
        ".btn.ghost{background:transparent;border-color:#A1A1AA;color:#18181B;}" +
        ".msg{font-size:13px;font-weight:700;color:#B91C1C;min-height:1.2em;}" +
        ".msg.ok{color:#15803D;}";

      const box = document.createElement("div");
      box.className = "box";

      const head = document.createElement("div");
      head.className = "head";
      const hTitle = document.createElement("span");
      hTitle.textContent = "\u2726 Save to Jacob's Bookmarks";
      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.className = "x";
      xBtn.textContent = "\u00d7";
      xBtn.onclick = function () { host.remove(); };
      head.append(hTitle, xBtn);

      const form = document.createElement("form");
      form.autocomplete = "off";

      const mkField = function (lbl, elNode) {
        const w = document.createElement("div");
        const l = document.createElement("label");
        l.textContent = lbl;
        w.append(l, elNode);
        return w;
      };

      const titleIn = document.createElement("input");
      titleIn.type = "text";
      titleIn.required = true;
      titleIn.value = pageTitle;

      const textIn = document.createElement("textarea");
      textIn.rows = 5;
      textIn.value = text;

      const labelsIn = document.createElement("input");
      labelsIn.type = "text";
      labelsIn.placeholder = "e.g. Research, Bible, History";

      const noteIn = document.createElement("textarea");
      noteIn.rows = 2;
      noteIn.placeholder = "Optional personal note...";

      const codeIn = document.createElement("input");
      codeIn.type = "password";
      codeIn.inputMode = "numeric";
      codeIn.required = true;
      codeIn.placeholder = "Enter save passcode";

      const msg = document.createElement("div");
      msg.className = "msg";

      const row = document.createElement("div");
      row.className = "row";
      const saveBtn = document.createElement("button");
      saveBtn.type = "submit";
      saveBtn.className = "btn";
      saveBtn.textContent = "Save Bookmark";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn ghost";
      cancelBtn.textContent = "Cancel";
      cancelBtn.onclick = function () { host.remove(); };
      row.append(saveBtn, cancelBtn);

      form.append(
        mkField("Title", titleIn),
        mkField(sel ? "Highlighted Text (editable)" : "Captured Page Text (editable)", textIn),
        mkField("Labels (comma-separated)", labelsIn),
        mkField("Optional Note", noteIn),
        mkField("Save Passcode", codeIn),
        row,
        msg
      );

      form.onsubmit = function (ev) {
        ev.preventDefault();
        msg.className = "msg";
        msg.textContent = "";
        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
        fetch(API_SAVE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: titleIn.value.trim(),
            url: pageUrl,
            content: textIn.value,
            labels: labelsIn.value,
            note: noteIn.value,
            code: codeIn.value.trim(),
          }),
        })
          .then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
          })
          .then(function (res) {
            if (!res.ok) {
              msg.textContent = res.data.error || ("Save failed (" + res.status + ").");
              saveBtn.disabled = false;
              saveBtn.textContent = "Save Bookmark";
            } else {
              msg.className = "msg ok";
              msg.textContent = "Saved to Jacob's Bookmarks!";
              codeIn.value = "";
              setTimeout(function () { host.remove(); }, 1100);
            }
          })
          .catch(function () {
            // Likely blocked by host page's Content-Security-Policy -> open popup fallback!
            host.remove();
            openFallback(titleIn.value.trim(), pageUrl, textIn.value);
          });
      };

      box.append(head, form);
      shadow.append(style, box);
      document.documentElement.appendChild(host);
      codeIn.focus();
    } catch (e) {
      const sel2 = (window.getSelection ? window.getSelection().toString() : "").trim();
      const p2 = new URLSearchParams();
      p2.set("title", (document.title || "Saved Page").slice(0, 300));
      p2.set("url", location.href.slice(0, 2048));
      p2.set("content", (sel2 || (document.body ? document.body.innerText : "")).slice(0, 6000));
      window.open(POPUP_URL + "#" + p2.toString(), "jacobsSaveWin", "width=520,height=680,resizable=yes,scrollbars=yes");
    }
  };

  return "javascript:(" + fnSrc.toString() + ")(" + JSON.stringify(apiSaveUrl) + "," + JSON.stringify(popupUrl) + ");";
}

function setupBookmarkletCode() {
  const code = buildBookmarkletHref();
  const dragLink = $("dragBookmarkletLink");
  dragLink.setAttribute("href", code);
  $("copyBookmarkletBtn").onclick = async () => {
    try {
      await navigator.clipboard.writeText(code);
      $("copyBookmarkletMsg").textContent = "Copied! Paste it into a new bookmark's URL box.";
    } catch {
      const ta = document.createElement("textarea");
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      $("copyBookmarkletMsg").textContent = "Copied! Paste it into a new bookmark's URL box.";
    }
  };
}

// ---------- Tag Helpers ----------
function collectTagCounts(items, field) {
  const map = new Map();
  for (const item of items) {
    for (const t of item[field] || []) {
      const key = t.toLowerCase();
      if (!map.has(key)) map.set(key, { name: t, count: 0 });
      map.get(key).count += 1;
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function appendTagToInput(inputEl, tagName) {
  const parts = inputEl.value.split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.some((p) => p.toLowerCase() === tagName.toLowerCase())) {
    parts.push(tagName);
  }
  inputEl.value = parts.join(", ");
}

function renderTagSuggestions(container, tags, targetInput) {
  container.textContent = "";
  for (const t of tags) {
    const chip = el("button", {
      type: "button",
      class: "suggest-chip",
      onclick: () => appendTagToInput(targetInput, t.name),
    }, "+ " + t.name);
    container.appendChild(chip);
  }
}

// ---------- Filtering & Sorting ----------
function filterAndSortItems(items, filter, type) {
  const q = filter.search.trim().toLowerCase();
  const tagField = type === "bookmark" ? "labels" : "categories";
  const activeTag = (type === "bookmark" ? filter.label : filter.category).toLowerCase();

  let list = items.filter((item) => {
    if (filter.starredOnly && !item.starred) return false;
    if (activeTag) {
      const hasTag = (item[tagField] || []).some((t) => t.toLowerCase() === activeTag);
      if (!hasTag) return false;
    }
    if (q) {
      const hay = type === "bookmark"
        ? [item.title, item.content, item.note, item.url, ...(item.labels || [])].join(" ").toLowerCase()
        : [item.title, item.body, ...(item.categories || [])].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filter.sort === "newest") {
    list = [...list].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  } else if (filter.sort === "oldest") {
    list = [...list].sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
  } else if (filter.sort === "az") {
    list = [...list].sort((a, b) => (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" }));
  } else {
    list = [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }
  return list;
}

// ---------- Pointer + Touch Drag-and-Drop Reorder ----------
function attachDragHandle(handleEl, listEl, itemId, canDrag, onReorder) {
  if (!canDrag) {
    handleEl.classList.add("disabled");
    handleEl.title = "Switch sort to My order and clear filters to reorder";
    return;
  }

  let activeDrag = null;

  const startDrag = (clientY, pointerId) => {
    const row = handleEl.closest(".item-card");
    if (!row) return;
    activeDrag = { row, pointerId, moved: false, startY: clientY };
    row.classList.add("dragging");
    document.body.classList.add("is-reordering");
  };

  const moveDrag = (clientY) => {
    if (!activeDrag) return;
    if (Math.abs(clientY - activeDrag.startY) > 4) activeDrag.moved = true;
    const rows = Array.from(listEl.querySelectorAll(".item-card:not(.dragging)"));
    let inserted = false;
    for (const other of rows) {
      const rect = other.getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      if (clientY < mid) {
        listEl.insertBefore(activeDrag.row, other);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      listEl.appendChild(activeDrag.row);
    }
  };

  const endDrag = () => {
    if (!activeDrag) return;
    const wasMoved = activeDrag.moved;
    activeDrag.row.classList.remove("dragging");
    document.body.classList.remove("is-reordering");
    activeDrag = null;
    if (wasMoved) {
      const orderedIds = Array.from(listEl.querySelectorAll(".item-card")).map((li) => li.dataset.id);
      onReorder(orderedIds);
    }
  };

  handleEl.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handleEl.setPointerCapture?.(e.pointerId);
    startDrag(e.clientY, e.pointerId);

    const onPointerMove = (ev) => {
      if (activeDrag && ev.pointerId === activeDrag.pointerId) {
        ev.preventDefault();
        moveDrag(ev.clientY);
      }
    };
    const onPointerUp = (ev) => {
      if (activeDrag && ev.pointerId === activeDrag.pointerId) {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        endDrag();
      }
    };
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  });

  // Fallback for touch-only simulation environments where PointerEvent may not fire on touchstart
  handleEl.addEventListener("touchstart", (e) => {
    if (activeDrag || e.touches.length !== 1) return;
    e.preventDefault();
    startDrag(e.touches[0].clientY, "touch");

    const onTouchMove = (ev) => {
      if (activeDrag && ev.touches.length === 1) {
        ev.preventDefault();
        moveDrag(ev.touches[0].clientY);
      }
    };
    const onTouchEnd = () => {
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      endDrag();
    };
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    window.addEventListener("touchcancel", onTouchEnd);
  }, { passive: false });
}

// ---------- Render Bookmarks ----------
function renderBookmarks() {
  const filterRow = $("bmFilterRow");
  filterRow.textContent = "";

  const allLabels = collectTagCounts(state.bookmarks, "labels");
  renderTagSuggestions($("qsLabelSuggestions"), allLabels, $("qsLabels"));

  const starredCount = state.bookmarks.filter((b) => b.starred).length;
  filterRow.appendChild(el("button", {
    type: "button",
    class: "filter-pill" + (!state.bmFilter.starredOnly && !state.bmFilter.label ? " active" : ""),
    onclick: () => { state.bmFilter.starredOnly = false; state.bmFilter.label = ""; renderBookmarks(); },
  }, `All (${state.bookmarks.length})`));

  filterRow.appendChild(el("button", {
    type: "button",
    class: "filter-pill" + (state.bmFilter.starredOnly ? " active" : ""),
    onclick: () => { state.bmFilter.starredOnly = !state.bmFilter.starredOnly; renderBookmarks(); },
  }, `★ Starred (${starredCount})`));

  for (const lbl of allLabels) {
    const active = state.bmFilter.label.toLowerCase() === lbl.name.toLowerCase();
    filterRow.appendChild(el("button", {
      type: "button",
      class: "filter-pill" + (active ? " active" : ""),
      onclick: () => {
        state.bmFilter.label = active ? "" : lbl.name;
        renderBookmarks();
      },
    }, `${lbl.name} (${lbl.count})`));
  }

  const visible = filterAndSortItems(state.bookmarks, state.bmFilter, "bookmark");
  const canDrag = state.bmFilter.sort === "order" && !state.bmFilter.search && !state.bmFilter.starredOnly && !state.bmFilter.label;

  $("bmCountLabel").textContent = `${visible.length} ${visible.length === 1 ? "bookmark" : "bookmarks"}`;
  $("bmDragHint").textContent = canDrag ? "Drag ⋮⋮ to reorder" : "Switch to My order & All to drag";

  const listEl = $("bmList");
  listEl.textContent = "";
  $("bmEmpty").hidden = visible.length > 0;

  for (const bm of visible) {
    const li = el("li", { class: "item-card", dataset: { id: bm.id } });

    const starBtn = el("button", {
      type: "button",
      class: "star-btn" + (bm.starred ? " starred" : ""),
      "aria-label": bm.starred ? "Unstar bookmark" : "Star bookmark",
      onclick: () => toggleStar("bookmark", bm.id),
    }, bm.starred ? "★" : "☆");

    const main = el("div", { class: "item-main" });
    main.appendChild(el("button", {
      type: "button",
      class: "item-title-btn",
      onclick: () => openReader("bookmark", bm.id, true),
    }, bm.title));

    main.appendChild(el("div", { class: "item-time" }, formatChicagoTime(bm.createdAt)));

    if (bm.content) {
      main.appendChild(el("p", { class: "item-preview" }, bm.content));
    }

    if (bm.labels && bm.labels.length > 0) {
      const tags = el("div", { class: "tag-list" });
      for (const lbl of bm.labels) {
        tags.appendChild(el("button", {
          type: "button",
          class: "tag-chip",
          onclick: () => {
            state.bmFilter.label = state.bmFilter.label.toLowerCase() === lbl.toLowerCase() ? "" : lbl;
            renderBookmarks();
          },
        }, lbl));
      }
      main.appendChild(tags);
    }

    const actions = el("div", { class: "item-actions" });
    actions.appendChild(el("button", {
      type: "button",
      class: "mini-btn",
      onclick: () => openReader("bookmark", bm.id, true),
    }, "Open"));

    if (bm.url) {
      actions.appendChild(el("a", {
        class: "mini-btn mini-btn-link",
        href: bm.url,
        target: "_blank",
        rel: "noopener noreferrer",
      }, "Link ↗"));
    }

    actions.appendChild(el("button", {
      type: "button",
      class: "mini-btn",
      onclick: () => openEditBookmark(bm.id),
    }, "Edit"));

    actions.appendChild(el("button", {
      type: "button",
      class: "mini-btn mini-btn-del",
      onclick: () => askDelete("bookmark", bm.id, bm.title),
    }, "Delete"));

    main.appendChild(actions);

    const handle = el("div", {
      class: "drag-handle",
      role: "button",
      tabindex: "0",
      "aria-label": "Drag to reorder " + bm.title,
    });
    handle.appendChild(el("span", { class: "drag-grip", "aria-hidden": "true" }, "⋮⋮"));
    attachDragHandle(handle, listEl, bm.id, canDrag, persistBookmarkOrder);

    li.append(starBtn, main, handle);
    listEl.appendChild(li);
  }
}

async function persistBookmarkOrder(orderedIds) {
  const rankMap = new Map(orderedIds.map((id, i) => [id, i]));
  state.bookmarks.forEach((b) => {
    if (rankMap.has(b.id)) b.sortOrder = rankMap.get(b.id);
  });
  state.bookmarks.sort((a, b) => a.sortOrder - b.sortOrder);
  const res = await apiRequest("/api/bookmarks/reorder", {
    method: "POST",
    body: JSON.stringify({ ids: orderedIds }),
  });
  if (res.ok) showToast("Order saved");
}

// ---------- Render Notes ----------
function renderNotes() {
  const filterRow = $("noteFilterRow");
  filterRow.textContent = "";

  const allCats = collectTagCounts(state.notes, "categories");
  renderTagSuggestions($("noteCategorySuggestions"), allCats, $("noteCategoriesInput"));

  const starredCount = state.notes.filter((n) => n.starred).length;
  filterRow.appendChild(el("button", {
    type: "button",
    class: "filter-pill" + (!state.noteFilter.starredOnly && !state.noteFilter.category ? " active" : ""),
    onclick: () => { state.noteFilter.starredOnly = false; state.noteFilter.category = ""; renderNotes(); },
  }, `All (${state.notes.length})`));

  filterRow.appendChild(el("button", {
    type: "button",
    class: "filter-pill" + (state.noteFilter.starredOnly ? " active" : ""),
    onclick: () => { state.noteFilter.starredOnly = !state.noteFilter.starredOnly; renderNotes(); },
  }, `★ Starred (${starredCount})`));

  for (const cat of allCats) {
    const active = state.noteFilter.category.toLowerCase() === cat.name.toLowerCase();
    filterRow.appendChild(el("button", {
      type: "button",
      class: "filter-pill" + (active ? " active" : ""),
      onclick: () => {
        state.noteFilter.category = active ? "" : cat.name;
        renderNotes();
      },
    }, `${cat.name} (${cat.count})`));
  }

  const visible = filterAndSortItems(state.notes, state.noteFilter, "note");
  const canDrag = state.noteFilter.sort === "order" && !state.noteFilter.search && !state.noteFilter.starredOnly && !state.noteFilter.category;

  $("noteCountLabel").textContent = `${visible.length} ${visible.length === 1 ? "note" : "notes"}`;
  $("noteDragHint").textContent = canDrag ? "Drag ⋮⋮ to reorder" : "Switch to My order & All to drag";

  const listEl = $("noteList");
  listEl.textContent = "";
  $("noteEmpty").hidden = visible.length > 0;

  for (const note of visible) {
    const li = el("li", { class: "item-card", dataset: { id: note.id } });

    const starBtn = el("button", {
      type: "button",
      class: "star-btn" + (note.starred ? " starred" : ""),
      "aria-label": note.starred ? "Unstar note" : "Star note",
      onclick: () => toggleStar("note", note.id),
    }, note.starred ? "★" : "☆");

    const main = el("div", { class: "item-main" });
    main.appendChild(el("button", {
      type: "button",
      class: "item-title-btn",
      onclick: () => openReader("note", note.id, true),
    }, note.title));

    main.appendChild(el("div", { class: "item-time" }, formatChicagoTime(note.createdAt)));

    if (note.body) {
      main.appendChild(el("p", { class: "item-preview" }, note.body));
    }

    if (note.categories && note.categories.length > 0) {
      const tags = el("div", { class: "tag-list" });
      for (const cat of note.categories) {
        tags.appendChild(el("button", {
          type: "button",
          class: "tag-chip",
          onclick: () => {
            state.noteFilter.category = state.noteFilter.category.toLowerCase() === cat.toLowerCase() ? "" : cat;
            renderNotes();
          },
        }, cat));
      }
      main.appendChild(tags);
    }

    const actions = el("div", { class: "item-actions" });
    actions.appendChild(el("button", {
      type: "button",
      class: "mini-btn",
      onclick: () => openReader("note", note.id, true),
    }, "Open"));
    actions.appendChild(el("button", {
      type: "button",
      class: "mini-btn",
      onclick: () => openEditNote(note.id),
    }, "Edit"));
    actions.appendChild(el("button", {
      type: "button",
      class: "mini-btn mini-btn-del",
      onclick: () => askDelete("note", note.id, note.title),
    }, "Delete"));
    main.appendChild(actions);

    const handle = el("div", {
      class: "drag-handle",
      role: "button",
      tabindex: "0",
      "aria-label": "Drag to reorder " + note.title,
    });
    handle.appendChild(el("span", { class: "drag-grip", "aria-hidden": "true" }, "⋮⋮"));
    attachDragHandle(handle, listEl, note.id, canDrag, persistNoteOrder);

    li.append(starBtn, main, handle);
    listEl.appendChild(li);
  }
}

async function persistNoteOrder(orderedIds) {
  const rankMap = new Map(orderedIds.map((id, i) => [id, i]));
  state.notes.forEach((n) => {
    if (rankMap.has(n.id)) n.sortOrder = rankMap.get(n.id);
  });
  state.notes.sort((a, b) => a.sortOrder - b.sortOrder);
  const res = await apiRequest("/api/notes/reorder", {
    method: "POST",
    body: JSON.stringify({ ids: orderedIds }),
  });
  if (res.ok) showToast("Note order saved");
}

// ---------- Star, Reader, Edit, Delete ----------
async function toggleStar(type, id) {
  if (type === "bookmark") {
    const bm = state.bookmarks.find((b) => b.id === id);
    if (!bm) return;
    const next = !bm.starred;
    bm.starred = next;
    renderBookmarks();
    if (state.readerItem?.type === "bookmark" && state.readerItem.id === id) {
      $("readerStarBtn").textContent = next ? "★" : "☆";
    }
    await apiRequest(`/api/bookmarks/${id}`, {
      method: "PUT",
      body: JSON.stringify({ starred: next }),
    });
  } else {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const next = !note.starred;
    note.starred = next;
    renderNotes();
    if (state.readerItem?.type === "note" && state.readerItem.id === id) {
      $("readerStarBtn").textContent = next ? "★" : "☆";
    }
    await apiRequest(`/api/notes/${id}`, {
      method: "PUT",
      body: JSON.stringify({ starred: next }),
    });
  }
}

function openReader(type, id, updateHash = true) {
  const item = type === "bookmark"
    ? state.bookmarks.find((b) => b.id === id)
    : state.notes.find((n) => n.id === id);
  if (!item) return;

  state.readerItem = { type, id };
  $("readerTitle").textContent = item.title;
  $("readerMeta").textContent = "Saved " + formatChicagoTime(item.createdAt);
  $("readerStarBtn").textContent = item.starred ? "★" : "☆";

  const tagsEl = $("readerTags");
  tagsEl.textContent = "";
  const tags = type === "bookmark" ? (item.labels || []) : (item.categories || []);
  for (const t of tags) {
    tagsEl.appendChild(el("span", { class: "tag-chip" }, t));
  }

  if (type === "bookmark" && item.url) {
    $("readerLinkWrap").hidden = false;
    $("readerLinkBtn").setAttribute("href", item.url);
    $("readerUrlHint").textContent = item.url;
  } else {
    $("readerLinkWrap").hidden = true;
  }

  if (type === "bookmark" && item.note) {
    $("readerNoteBox").hidden = false;
    $("readerNoteText").textContent = item.note;
  } else {
    $("readerNoteBox").hidden = true;
  }

  $("readerBody").textContent = type === "bookmark" ? (item.content || "(No saved text)") : (item.body || "");
  $("readerOverlay").hidden = false;

  if (updateHash) {
    history.pushState(null, "", type === "bookmark" ? `#bookmark/${id}` : `#note/${id}`);
  }
}

function closeReader() {
  $("readerOverlay").hidden = true;
  state.readerItem = null;
  if (location.hash.startsWith("#bookmark/") || location.hash.startsWith("#note/")) {
    history.replaceState(null, "", location.pathname + location.search);
  }
}

function openEditBookmark(id) {
  const bm = state.bookmarks.find((b) => b.id === id);
  if (!bm) return;
  $("editBmId").value = bm.id;
  $("editBmTitle").value = bm.title;
  $("editBmUrl").value = bm.url || "";
  $("editBmLabels").value = (bm.labels || []).join(", ");
  $("editBmNote").value = bm.note || "";
  $("editBmContent").value = bm.content || "";
  $("editBmMsg").textContent = "";
  $("editBmOverlay").hidden = false;
}

function openEditNote(id) {
  const note = state.notes.find((n) => n.id === id);
  if (!note) return;
  $("noteEditId").value = note.id;
  $("noteFormTitle").textContent = "Edit Study Note";
  $("noteTitleInput").value = note.title;
  $("noteCategoriesInput").value = (note.categories || []).join(", ");
  $("noteBodyInput").value = note.body || "";
  $("noteFormMsg").textContent = "";
  $("noteFormCard").hidden = false;
  $("noteTitleInput").focus();
}

function askDelete(type, id, title) {
  state.pendingDelete = { type, id, title };
  $("confirmTitle").textContent = type === "bookmark" ? "Delete Bookmark?" : "Delete Note?";
  $("confirmText").textContent = `Are you sure you want to permanently delete "${title}"?`;
  $("confirmOverlay").hidden = false;
}

function closeConfirm() {
  $("confirmOverlay").hidden = true;
  state.pendingDelete = null;
}

// ---------- Event Wiring ----------

// ---------- Jacob's Healing (Rapid Cycling Tracker) ----------
function updateHealingTrashBadge() {
  const badge = $("healingTrashBadge");
  if (!badge) return;
  const count = state.healingTrash.length;
  badge.textContent = String(count);
  badge.hidden = count === 0;
}

function setHealingView(viewName) {
  const v = viewName === "quick-list" ? "quick-list" : viewName === "instructions" ? "instructions" : "healing-hands";
  state.healingView = v;
  $("healingViewSelect").value = v;
  $("healingHandsView").hidden = v !== "healing-hands";
  $("healingQuickView").hidden = v !== "quick-list";
  $("healingInstructionsView").hidden = v !== "instructions";
  $("healingListMeta").hidden = v === "instructions";
  $("addHealingBtn").hidden = v === "instructions";
}

function isSafeImageUrl(u) {
  if (!u || typeof u !== "string") return false;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

async function reorderHealing(orderedIds) {
  const byId = new Map(state.healing.map((item) => [item.id, item]));
  state.healing = orderedIds.map((id, idx) => {
    const item = byId.get(id);
    if (item) item.sortOrder = idx + 1;
    return item;
  }).filter(Boolean);
  renderHealing();
  const res = await apiRequest("/api/healing/reorder", {
    method: "POST",
    body: JSON.stringify({ ids: orderedIds }),
  });
  if (res.ok) {
    showToast("Order saved");
  } else {
    showToast("Could not save order.");
  }
}

function openHealingEditModal(item = null, slotNumber = null) {
  $("healingEditMsg").textContent = "";
  if (item) {
    $("healingEditId").value = item.id;
    $("healingEditHeading").textContent = slotNumber ? `Update #${slotNumber}` : "Update Dream Item";
    $("healingTitleInput").value = item.title || "";
    $("healingDreamInput").value = item.dream || "";
    $("healingOutcomeInput").value = item.outcome || "";
    $("healingImageInput").value = item.imageUrl || "";
    $("healingEditSubmitBtn").textContent = "Save Changes";
  } else {
    if (state.healing.length >= HEALING_MAX_ITEMS) {
      showToast(`Maximum ${HEALING_MAX_ITEMS} items reached.`);
      return;
    }
    $("healingEditId").value = "";
    $("healingEditHeading").textContent = `Add Item #${state.healing.length + 1}`;
    $("healingEditForm").reset();
    $("healingEditSubmitBtn").textContent = "Add Item";
  }
  $("healingEditOverlay").hidden = false;
  setTimeout(() => $("healingTitleInput").focus(), 40);
}

function closeHealingEditModal() {
  $("healingEditOverlay").hidden = true;
  $("healingEditMsg").textContent = "";
}

async function trashHealingItem(id) {
  const res = await apiRequest(`/api/healing/${id}/trash`, { method: "POST" });
  if (!res.ok) {
    showToast(res.data.error || "Could not move item to Trash.");
    return;
  }
  state.healing = res.data.items || [];
  state.healingTrash = res.data.trash || [];
  renderHealing();
  showToast("Moved to Trash — restore from ☰ menu");
}

function openHealingTrashModal() {
  renderHealingTrash();
  $("healingTrashOverlay").hidden = false;
}

function closeHealingTrashModal() {
  $("healingTrashOverlay").hidden = true;
}

function renderHealingTrash() {
  updateHealingTrashBadge();
  const listEl = $("healingTrashList");
  listEl.textContent = "";
  const isEmpty = state.healingTrash.length === 0;
  $("healingTrashEmpty").hidden = !isEmpty;

  for (const item of state.healingTrash) {
    const li = el("li", { class: "trash-item", dataset: { id: item.id } });
    const title = item.title || "(Untitled slot)";
    li.appendChild(el("div", { class: "trash-item-title" }, title));

    const parts = [];
    if (item.dream) parts.push("Dream: " + item.dream);
    if (item.outcome) parts.push("Outcome: " + item.outcome);
    if (item.deletedAt) parts.push("Deleted: " + formatChicagoTime(item.deletedAt));
    if (parts.length > 0) {
      li.appendChild(el("div", { class: "trash-item-snippet" }, parts.join("\n")));
    }

    const row = el("div", { class: "btn-row" });
    row.appendChild(el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      onclick: async () => {
        const res = await apiRequest(`/api/healing/${item.id}/restore`, { method: "POST" });
        if (!res.ok) {
          showToast(res.data.error || "Could not restore item.");
          return;
        }
        state.healing = res.data.items || [];
        state.healingTrash = res.data.trash || [];
        renderHealing();
        renderHealingTrash();
        showToast("Restored to end of list");
      },
    }, "Restore"));

    row.appendChild(el("button", {
      type: "button",
      class: "btn btn-danger-ghost btn-sm",
      onclick: () => {
        state.pendingDelete = { type: "healing-purge", id: item.id, title };
        $("confirmTitle").textContent = "Delete Forever?";
        $("confirmText").textContent = `Permanently delete "${title}"? This cannot be undone.`;
        $("confirmDeleteBtn").textContent = "Delete Forever";
        $("confirmOverlay").hidden = false;
      },
    }, "Delete Forever"));

    li.appendChild(row);
    listEl.appendChild(li);
  }
}

function renderHealing() {
  updateHealingTrashBadge();
  const total = state.healing.length;
  const filled = state.healing.filter((it) => it.title || it.dream || it.outcome).length;
  $("healingCountLabel").textContent = `${total} slots (${filled} filled) · Max ${HEALING_MAX_ITEMS}`;
  $("addHealingBtn").disabled = total >= HEALING_MAX_ITEMS;

  // 1. Render Healing Hands (main list)
  const handsList = $("healingHandsList");
  handsList.textContent = "";

  state.healing.forEach((item, idx) => {
    const num = idx + 1;
    const isEmpty = !item.title && !item.dream && !item.outcome && !item.imageUrl;
    const li = el("li", {
      class: "item-card healing-card" + (isEmpty ? " empty-slot" : ""),
      dataset: { id: item.id },
    });

    const handle = el("button", {
      type: "button",
      class: "drag-handle",
      "aria-label": `Drag to reorder item ${num}`,
      title: "Drag to reorder",
    }, "⋮⋮");
    attachDragHandle(handle, handsList, item.id, true, reorderHealing);
    li.appendChild(handle);

    const body = el("div", { class: "healing-card-body" });
    const heading = el("h3", { class: "healing-card-heading" });
    heading.appendChild(el("span", { class: "healing-num-badge" }, `#${num} - `));
    if (item.title) {
      heading.appendChild(document.createTextNode(item.title));
    } else {
      heading.appendChild(el("span", { class: "healing-empty-hint" }, "(Empty slot — tap Update to fill)"));
    }
    body.appendChild(heading);

    const dreamBlock = el("div", { class: "healing-field-block" });
    dreamBlock.appendChild(el("div", { class: "healing-field-label" }, "Dream:"));
    dreamBlock.appendChild(el("div", { class: "healing-field-text" + (item.dream ? "" : " is-empty") }, item.dream || "Not set yet"));
    body.appendChild(dreamBlock);

    const outcomeBlock = el("div", { class: "healing-field-block" });
    outcomeBlock.appendChild(el("div", { class: "healing-field-label" }, "Outcome:"));
    outcomeBlock.appendChild(el("div", { class: "healing-field-text" + (item.outcome ? "" : " is-empty") }, item.outcome || "Not set yet"));
    body.appendChild(outcomeBlock);

    const imgBox = el("div", { class: "healing-image-box" });
    if (isSafeImageUrl(item.imageUrl)) {
      const img = el("img", { src: item.imageUrl, alt: item.title || `Dream ${num}`, loading: "lazy" });
      img.addEventListener("error", () => {
        imgBox.textContent = "Image preview unavailable (Image uploads coming soon)";
      });
      imgBox.appendChild(img);
    } else {
      imgBox.textContent = "Image area — Coming soon";
    }
    body.appendChild(imgBox);

    const actions = el("div", { class: "healing-card-actions" });
    actions.appendChild(el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      onclick: () => openHealingEditModal(item, num),
    }, "Update"));
    actions.appendChild(el("button", {
      type: "button",
      class: "btn btn-danger-ghost btn-sm",
      onclick: () => trashHealingItem(item.id),
    }, "Delete"));
    body.appendChild(actions);

    li.appendChild(body);
    handsList.appendChild(li);
  });

  // 2. Render Quick List (compact titles only, drag-reorderable)
  const quickList = $("healingQuickList");
  quickList.textContent = "";

  state.healing.forEach((item, idx) => {
    const num = idx + 1;
    const isEmpty = !item.title && !item.dream && !item.outcome;
    const li = el("li", {
      class: "item-card quick-item-row" + (isEmpty ? " empty-slot" : ""),
      dataset: { id: item.id },
    });

    const handle = el("button", {
      type: "button",
      class: "drag-handle",
      "aria-label": `Drag to reorder item ${num}`,
      title: "Drag to reorder",
    }, "⋮⋮");
    attachDragHandle(handle, quickList, item.id, true, reorderHealing);
    li.appendChild(handle);

    const titleBtn = el("button", {
      type: "button",
      class: "quick-item-title",
      onclick: () => openHealingEditModal(item, num),
    });
    titleBtn.appendChild(el("span", { class: "healing-num-badge" }, `#${num} - `));
    if (item.title) {
      titleBtn.appendChild(document.createTextNode(item.title));
    } else {
      titleBtn.appendChild(el("span", { class: "healing-empty-hint" }, "(Empty slot)"));
    }
    li.appendChild(titleBtn);

    quickList.appendChild(li);
  });
}

function wireEvents() {
  // The tabs are plain <a href> links and navigate to their own URLs.
  if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
    for (const link of document.querySelectorAll("a.tab-btn")) {
      link.setAttribute("href", "/hub/" + link.dataset.target + "/" + location.search);
    }
  }

  window.addEventListener("hashchange", handleHashNavigation);

  $("retryConnBtn").addEventListener("click", checkBackendAndBoot);

  // Unlock form
  $("unlockForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("unlockCodeInput").value.trim();
    if (!code) return;
    clearInterval(state.lockCountdownTimer);
    $("unlockMsg").textContent = "";
    $("unlockSubmitBtn").disabled = true;
    $("unlockSubmitBtn").textContent = "Checking...";
    try {
      const res = await apiRequest("/api/unlock", {
        method: "POST",
        noAuth: true,
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        if (res.status === 429 && res.data.retryAfterSeconds) {
          startLockCountdown(res.data.retryAfterSeconds);
        } else {
          $("unlockMsg").textContent = res.data.error || "Wrong passcode.";
        }
        $("unlockCodeInput").value = "";
        $("unlockCodeInput").focus();
      } else {
        state.token = res.data.token;
        sessionStorage.setItem(SESSION_KEY, state.token);
        const loaded = await loadAllData();
        if (loaded) {
          showAppShell();
        } else if (state.token) {
          const locking = apiRequest("/api/lock", { method: "POST" });
          clearSession();
          showLockGate("Could not load your private data. Please try unlocking again.");
          try { await locking; } catch { /* ignore */ }
        }
      }
    } catch {
      $("unlockMsg").textContent = "Could not reach private storage.";
    } finally {
      $("unlockSubmitBtn").disabled = false;
      $("unlockSubmitBtn").textContent = "Unlock";
    }
  });

  // Quick Save drawer
  $("toggleQuickSaveBtn").addEventListener("click", () => {
    $("bookmarkletCard").hidden = true;
    $("quickSaveCard").hidden = !$("quickSaveCard").hidden;
    if (!$("quickSaveCard").hidden) $("qsTitle").focus();
  });
  const closeQs = () => { $("quickSaveCard").hidden = true; $("qsMsg").textContent = ""; };
  $("closeQuickSaveBtn").addEventListener("click", closeQs);
  $("qsCancelBtn").addEventListener("click", closeQs);

  $("quickSaveForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("qsMsg").textContent = "";
    $("qsSubmitBtn").disabled = true;
    const res = await apiRequest("/api/bookmarks", {
      method: "POST",
      body: JSON.stringify({
        title: $("qsTitle").value.trim(),
        url: $("qsUrl").value.trim(),
        content: $("qsContent").value,
        labels: $("qsLabels").value,
        note: $("qsNote").value,
      }),
    });
    $("qsSubmitBtn").disabled = false;
    if (!res.ok) {
      $("qsMsg").textContent = res.data.error || "Could not save bookmark.";
      return;
    }
    state.bookmarks.unshift(res.data.bookmark);
    $("quickSaveForm").reset();
    closeQs();
    renderBookmarks();
    showToast("Bookmark saved");
  });

  // Bookmarklet drawer
  $("toggleBookmarkletBtn").addEventListener("click", () => {
    $("quickSaveCard").hidden = true;
    $("bookmarkletCard").hidden = !$("bookmarkletCard").hidden;
  });
  $("closeBookmarkletBtn").addEventListener("click", () => { $("bookmarkletCard").hidden = true; });

  // Bookmark search & sort
  $("bmSearchInput").addEventListener("input", (e) => {
    state.bmFilter.search = e.target.value;
    renderBookmarks();
  });
  $("bmSortSelect").addEventListener("change", (e) => {
    state.bmFilter.sort = e.target.value;
    renderBookmarks();
  });

  // Edit bookmark modal
  $("closeEditBmBtn").addEventListener("click", () => { $("editBmOverlay").hidden = true; });
  $("editBmCancelBtn").addEventListener("click", () => { $("editBmOverlay").hidden = true; });
  $("editBmForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = $("editBmId").value;
    $("editBmMsg").textContent = "";
    $("editBmSubmitBtn").disabled = true;
    const res = await apiRequest(`/api/bookmarks/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        title: $("editBmTitle").value.trim(),
        url: $("editBmUrl").value.trim(),
        labels: $("editBmLabels").value,
        note: $("editBmNote").value,
        content: $("editBmContent").value,
      }),
    });
    $("editBmSubmitBtn").disabled = false;
    if (!res.ok) {
      $("editBmMsg").textContent = res.data.error || "Could not update bookmark.";
      return;
    }
    const idx = state.bookmarks.findIndex((b) => b.id === id);
    if (idx !== -1) state.bookmarks[idx] = res.data.bookmark;
    $("editBmOverlay").hidden = true;
    renderBookmarks();
    if (state.readerItem?.type === "bookmark" && state.readerItem.id === id) {
      openReader("bookmark", id, false);
    }
    showToast("Bookmark updated");
  });

  // Notes form
  $("newNoteBtn").addEventListener("click", () => {
    $("noteEditId").value = "";
    $("noteFormTitle").textContent = "New Study Note";
    $("noteForm").reset();
    $("noteFormMsg").textContent = "";
    $("noteFormCard").hidden = false;
    $("noteTitleInput").focus();
  });
  const closeNoteForm = () => { $("noteFormCard").hidden = true; $("noteFormMsg").textContent = ""; };
  $("closeNoteFormBtn").addEventListener("click", closeNoteForm);
  $("noteCancelBtn").addEventListener("click", closeNoteForm);

  $("noteForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("noteEditId").value;
    $("noteFormMsg").textContent = "";
    $("noteSubmitBtn").disabled = true;
    const payload = {
      title: $("noteTitleInput").value.trim(),
      categories: $("noteCategoriesInput").value,
      body: $("noteBodyInput").value,
    };
    const res = editId
      ? await apiRequest(`/api/notes/${editId}`, { method: "PUT", body: JSON.stringify(payload) })
      : await apiRequest("/api/notes", { method: "POST", body: JSON.stringify(payload) });
    $("noteSubmitBtn").disabled = false;
    if (!res.ok) {
      $("noteFormMsg").textContent = res.data.error || "Could not save note.";
      return;
    }
    if (editId) {
      const idx = state.notes.findIndex((n) => n.id === editId);
      if (idx !== -1) state.notes[idx] = res.data.note;
      if (state.readerItem?.type === "note" && state.readerItem.id === editId) {
        openReader("note", editId, false);
      }
      showToast("Note updated");
    } else {
      state.notes.unshift(res.data.note);
      showToast("Note saved");
    }
    $("noteForm").reset();
    closeNoteForm();
    renderNotes();
  });

  // Note search & sort
  $("noteSearchInput").addEventListener("input", (e) => {
    state.noteFilter.search = e.target.value;
    renderNotes();
  });
  $("noteSortSelect").addEventListener("change", (e) => {
    state.noteFilter.sort = e.target.value;
    renderNotes();
  });

  // Reader actions
  $("readerBackBtn").addEventListener("click", closeReader);
  $("readerStarBtn").addEventListener("click", () => {
    if (state.readerItem) toggleStar(state.readerItem.type, state.readerItem.id);
  });
  $("readerEditBtn").addEventListener("click", () => {
    if (!state.readerItem) return;
    if (state.readerItem.type === "bookmark") {
      openEditBookmark(state.readerItem.id);
    } else {
      const id = state.readerItem.id;
      closeReader();
      openEditNote(id);
    }
  });
  $("readerDeleteBtn").addEventListener("click", () => {
    if (!state.readerItem) return;
    const { type, id } = state.readerItem;
    const item = type === "bookmark"
      ? state.bookmarks.find((b) => b.id === id)
      : state.notes.find((n) => n.id === id);
    if (item) askDelete(type, id, item.title);
  });


  // Healing dropdown, add, edit modal & trash modal
  $("healingViewSelect").addEventListener("change", (e) => {
    setHealingView(e.target.value);
  });
  $("addHealingBtn").addEventListener("click", () => openHealingEditModal(null));
  $("closeHealingEditBtn").addEventListener("click", closeHealingEditModal);
  $("healingEditCancelBtn").addEventListener("click", closeHealingEditModal);
  $("healingEditForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("healingEditId").value;
    $("healingEditMsg").textContent = "";
    $("healingEditSubmitBtn").disabled = true;
    const payload = {
      title: $("healingTitleInput").value.trim(),
      dream: $("healingDreamInput").value.trim(),
      outcome: $("healingOutcomeInput").value.trim(),
      imageUrl: $("healingImageInput").value.trim(),
    };
    const res = editId
      ? await apiRequest(`/api/healing/${editId}`, { method: "PUT", body: JSON.stringify(payload) })
      : await apiRequest("/api/healing", { method: "POST", body: JSON.stringify(payload) });
    $("healingEditSubmitBtn").disabled = false;
    if (!res.ok) {
      $("healingEditMsg").textContent = res.data.error || "Could not save item.";
      return;
    }
    if (editId) {
      const idx = state.healing.findIndex((it) => it.id === editId);
      if (idx !== -1) state.healing[idx] = res.data.item;
      showToast("Item updated");
    } else {
      state.healing = res.data.items || [...state.healing, res.data.item];
      showToast("Item added");
    }
    closeHealingEditModal();
    renderHealing();
  });

  $("healingTrashMenuBtn").addEventListener("click", () => {
    $("menuPanel").hidden = true;
    $("menuBtn").setAttribute("aria-expanded", "false");
    openHealingTrashModal();
  });
  $("closeHealingTrashBtn").addEventListener("click", closeHealingTrashModal);
  $("healingTrashDoneBtn").addEventListener("click", closeHealingTrashModal);

  // Confirm delete modal
  $("confirmCancelBtn").addEventListener("click", closeConfirm);
  $("confirmDeleteBtn").addEventListener("click", async () => {
    if (!state.pendingDelete) return;
    const { type, id } = state.pendingDelete;
    $("confirmDeleteBtn").disabled = true;
    const path = type === "bookmark"
      ? `/api/bookmarks/${id}`
      : type === "healing-purge"
      ? `/api/healing/${id}/purge`
      : `/api/notes/${id}`;
    const res = await apiRequest(path, { method: "DELETE" });
    $("confirmDeleteBtn").disabled = false;
    $("confirmDeleteBtn").textContent = "Delete";
    closeConfirm();
    if (!res.ok) {
      showToast("Could not delete item.");
      return;
    }
    if (type === "bookmark") {
      state.bookmarks = state.bookmarks.filter((b) => b.id !== id);
      renderBookmarks();
    } else if (type === "healing-purge") {
      state.healingTrash = res.data.trash || state.healingTrash.filter((it) => it.id !== id);
      renderHealingTrash();
      showToast("Deleted forever");
      return;
    } else {
      state.notes = state.notes.filter((n) => n.id !== id);
      renderNotes();
    }
    if (state.readerItem?.type === type && state.readerItem.id === id) {
      closeReader();
    }
    showToast("Deleted");
  });
}

// ---------- Boot ----------
setupMenuAndTheme();
wireEvents();
setActiveTab(detectInitialTab(), false);
checkBackendAndBoot();

// If the browser restores a cached page with Back/Forward, recheck the current session.
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    $("appShell").hidden = true;
    clearPrivateContent();
    location.reload();
  }
});
