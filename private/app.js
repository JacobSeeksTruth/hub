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
  if (!isHealing) pauseArchiveRecordings();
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
  pauseArchiveRecordings();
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
  if (typeof stopPracticeSession === "function") stopPracticeSession();
  if (typeof revokeAllHealingPhotoUrls === "function") revokeAllHealingPhotoUrls();
  if (typeof clearCreateImagesReference === "function") clearCreateImagesReference();
  if (typeof healingImagesExpanded !== "undefined") healingImagesExpanded.clear();
  for (const img of document.querySelectorAll("#healingPanel img, #healingEditOverlay img, #practiceStageOverlay img, #healingCreateImagesView img")) {
    img.removeAttribute("src");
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

function pauseArchiveRecordings(except = null) {
  for (const audio of document.querySelectorAll(".practice-recording-audio")) {
    if (audio !== except && !audio.paused) audio.pause();
  }
}

document.addEventListener("play", (e) => {
  if (e.target instanceof HTMLAudioElement && e.target.classList.contains("practice-recording-audio")) {
    pauseArchiveRecordings(e.target);
  }
}, true);

function setHealingView(viewName) {
  const v = viewName === "quick-list" ? "quick-list"
    : viewName === "instructions" ? "instructions"
    : viewName === "practice" ? "practice"
    : viewName === "create-images" ? "create-images"
    : "healing-hands";
  state.healingView = v;
  $("healingViewSelect").value = v;
  $("healingHandsView").hidden = v !== "healing-hands";
  $("healingQuickView").hidden = v !== "quick-list";
  $("healingInstructionsView").hidden = v !== "instructions";
  $("healingPracticeView").hidden = v !== "practice";
  $("healingCreateImagesView").hidden = v !== "create-images";
  const hideMeta = v === "instructions" || v === "practice" || v === "create-images";
  $("healingListMeta").hidden = hideMeta;
  $("addHealingBtn").hidden = hideMeta;
  $("healingOfflineHelper").hidden = hideMeta;
  $("healingImageToggleRow").hidden = v !== "healing-hands";
  if (v !== "practice") pauseArchiveRecordings();
  if (v === "practice") updatePracticeSetupSummary();
  if (v === "create-images") updateCreateImagesView();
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

// ---------- Healing Photos (Private KV + On-Device Cache Storage) ----------
const PHOTO_CACHE_NAME = "jacobs-healing-photos-v1";
const SOUND_CACHE_NAME = "jacobs-healing-sounds-v1";
const PRACTICE_SOUND_NAMES = [
  "countdown-beep",
  "gong",
  "singing-bowl",
  "bell-ring",
  "sharp-bell",
  "completion",
];

const healingPhotoObjectUrls = new Map(); // cacheKey -> blob: URL
let editPhotoDraft = {
  dream: { blob: null, contentType: "", remove: false, previewUrl: "" },
  outcome: { blob: null, contentType: "", remove: false, previewUrl: "" },
};

function healingPhotoCacheUrl(itemId, slot, version) {
  return `${getApiBase()}/api/healing/${itemId}/photo/${slot}?v=${encodeURIComponent(version)}`;
}

function revokeAllHealingPhotoUrls() {
  for (const url of healingPhotoObjectUrls.values()) {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  healingPhotoObjectUrls.clear();
  for (const slot of ["dream", "outcome"]) {
    if (editPhotoDraft[slot]?.previewUrl) {
      try { URL.revokeObjectURL(editPhotoDraft[slot].previewUrl); } catch { /* ignore */ }
      editPhotoDraft[slot].previewUrl = "";
    }
  }
}

async function pruneOldPhotoCacheEntries(cache, itemId, slot, keepUrl = "") {
  try {
    const prefix = `${getApiBase()}/api/healing/${itemId}/photo/${slot}`;
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => req.url.startsWith(prefix) && req.url !== keepUrl)
        .map((req) => cache.delete(req))
    );
  } catch { /* ignore */ }
}

async function deleteCachedHealingPhotos(itemId, slot = null) {
  const slots = slot ? [slot] : ["dream", "outcome"];
  for (const s of slots) {
    for (const [k, objUrl] of Array.from(healingPhotoObjectUrls.entries())) {
      if (k.startsWith(`${getApiBase()}/api/healing/${itemId}/photo/${s}`)) {
        try { URL.revokeObjectURL(objUrl); } catch { /* ignore */ }
        healingPhotoObjectUrls.delete(k);
      }
    }
    if ("caches" in window) {
      try {
        const cache = await caches.open(PHOTO_CACHE_NAME);
        await pruneOldPhotoCacheEntries(cache, itemId, s, "");
      } catch { /* ignore */ }
    }
  }
}

async function putBlobInPhotoCache(itemId, slot, version, blob, contentType) {
  const cacheUrl = healingPhotoCacheUrl(itemId, slot, version);
  const objUrl = URL.createObjectURL(blob);
  const prev = healingPhotoObjectUrls.get(cacheUrl);
  if (prev) {
    try { URL.revokeObjectURL(prev); } catch { /* ignore */ }
  }
  healingPhotoObjectUrls.set(cacheUrl, objUrl);
  if ("caches" in window) {
    try {
      const cache = await caches.open(PHOTO_CACHE_NAME);
      await pruneOldPhotoCacheEntries(cache, itemId, slot, cacheUrl);
      await cache.put(cacheUrl, new Response(blob, {
        status: 200,
        headers: { "Content-Type": contentType || blob.type || "image/webp" },
      }));
    } catch { /* ignore */ }
  }
  return objUrl;
}

async function getHealingPhotoUrl(itemId, slot, version) {
  if (!itemId || !version) return "";
  const cacheUrl = healingPhotoCacheUrl(itemId, slot, version);
  if (healingPhotoObjectUrls.has(cacheUrl)) {
    return healingPhotoObjectUrls.get(cacheUrl);
  }

  // 1. Check on-device Cache Storage first (zero network bandwidth on reload!)
  if ("caches" in window) {
    try {
      const cache = await caches.open(PHOTO_CACHE_NAME);
      const cached = await cache.match(cacheUrl);
      if (cached) {
        const blob = await cached.blob();
        const objUrl = URL.createObjectURL(blob);
        healingPhotoObjectUrls.set(cacheUrl, objUrl);
        return objUrl;
      }
    } catch { /* fall through to network */ }
  }

  // 2. Fetch privately with session token
  if (!state.token) return "";
  const res = await fetch(cacheUrl, {
    headers: { Authorization: "Bearer " + state.token },
  });
  if (res.status === 401) {
    clearSession();
    showLockGate("Your session expired. Please enter your passcode again.");
    return "";
  }
  if (!res.ok) return "";
  const blob = await res.blob();
  const contentType = res.headers.get("Content-Type") || blob.type || "image/webp";
  return await putBlobInPhotoCache(itemId, slot, version, blob, contentType);
}

function formatKb(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

async function loadImageSource(file) {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file);
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch { /* fallback to Image */ }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        close: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image file."));
    };
    img.src = url;
  });
}

async function processImageToSquare800(file) {
  const loaded = await loadImageSource(file);
  try {
    const size = 800;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const side = Math.min(loaded.width, loaded.height);
    const sx = Math.floor((loaded.width - side) / 2);
    const sy = Math.floor((loaded.height - side) / 2);
    ctx.drawImage(loaded.source, sx, sy, side, side, 0, 0, size, size);

    // Prefer WebP; fall back to JPEG if browser lacks WebP encoder
    let format = "image/webp";
    let testBlob = await canvasToBlob(canvas, format, 0.82);
    if (!testBlob || testBlob.type !== "image/webp") {
      format = "image/jpeg";
      testBlob = await canvasToBlob(canvas, format, 0.82);
    }

    // Gently step down quality if larger than ~105 KB to target 50-100 KB
    let bestBlob = testBlob;
    for (const q of [0.72, 0.62, 0.52, 0.42]) {
      if (!bestBlob || bestBlob.size <= 105 * 1024) break;
      const next = await canvasToBlob(canvas, format, q);
      if (next) bestBlob = next;
    }

    if (!bestBlob) throw new Error("Could not compress image.");
    if (bestBlob.size > 495 * 1024) {
      throw new Error("Compressed photo is still over 500 KB. Try another photo.");
    }
    return {
      blob: bestBlob,
      contentType: format,
      sizeBytes: bestBlob.size,
      label: format === "image/webp" ? "WebP" : "JPEG",
    };
  } finally {
    loaded.close();
  }
}

function resetEditPhotoDraft() {
  for (const slot of ["dream", "outcome"]) {
    if (editPhotoDraft[slot]?.previewUrl) {
      try { URL.revokeObjectURL(editPhotoDraft[slot].previewUrl); } catch { /* ignore */ }
    }
    editPhotoDraft[slot] = { blob: null, contentType: "", remove: false, previewUrl: "" };
  }
}

function renderEditPhotoSlot(slot, imgUrl, statusText, hasPhoto) {
  const preview = $(slot === "dream" ? "dreamPhotoPreview" : "outcomePhotoPreview");
  const status = $(slot === "dream" ? "dreamPhotoStatus" : "outcomePhotoStatus");
  const removeBtn = $(slot === "dream" ? "removeDreamPhotoBtn" : "removeOutcomePhotoBtn");
  preview.textContent = "";
  if (imgUrl) {
    preview.appendChild(el("img", { src: imgUrl, alt: slot === "dream" ? "Dream preview" : "Outcome preview" }));
  } else {
    preview.appendChild(el("span", { class: "photo-placeholder-text" }, "800×800 square"));
  }
  status.textContent = statusText;
  removeBtn.hidden = !hasPhoto;
}

function openHealingEditModal(item = null, slotNumber = null) {
  $("healingEditMsg").textContent = "";
  resetEditPhotoDraft();
  $("healingDreamPhotoInput").value = "";
  $("healingOutcomePhotoInput").value = "";

  if (item) {
    $("healingEditId").value = item.id;
    $("healingEditHeading").textContent = slotNumber ? `Update #${slotNumber}` : "Update Dream Item";
    $("healingTitleInput").value = item.title || "";
    $("healingDreamInput").value = item.dream || "";
    $("healingOutcomeInput").value = item.outcome || "";
    $("healingEditSubmitBtn").textContent = "Save Changes";

    for (const slot of ["dream", "outcome"]) {
      const v = slot === "dream" ? item.dreamImageV : item.outcomeImageV;
      if (v) {
        renderEditPhotoSlot(slot, "", "Loading saved photo…", true);
        getHealingPhotoUrl(item.id, slot, v).then((url) => {
          if ($("healingEditId").value === item.id && !editPhotoDraft[slot].blob && !editPhotoDraft[slot].remove) {
            renderEditPhotoSlot(slot, url, url ? "Saved · Cached" : "No photo", !!url);
          }
        });
      } else {
        renderEditPhotoSlot(slot, "", "No photo", false);
      }
    }
  } else {
    if (state.healing.length >= HEALING_MAX_ITEMS) {
      showToast(`Maximum ${HEALING_MAX_ITEMS} items reached.`);
      return;
    }
    $("healingEditId").value = "";
    $("healingEditHeading").textContent = `Add Item #${state.healing.length + 1}`;
    $("healingEditForm").reset();
    $("healingEditSubmitBtn").textContent = "Add Item";
    renderEditPhotoSlot("dream", "", "No photo", false);
    renderEditPhotoSlot("outcome", "", "No photo", false);
  }
  $("healingEditOverlay").hidden = false;
  setTimeout(() => $("healingTitleInput").focus(), 40);
}

function closeHealingEditModal() {
  $("healingEditOverlay").hidden = true;
  $("healingEditMsg").textContent = "";
  resetEditPhotoDraft();
}

async function handlePhotoFilePick(slot, file) {
  if (!file) return;
  const statusEl = $(slot === "dream" ? "dreamPhotoStatus" : "outcomePhotoStatus");
  statusEl.textContent = "Processing 800×800…";
  try {
    const processed = await processImageToSquare800(file);
    if (editPhotoDraft[slot].previewUrl) {
      try { URL.revokeObjectURL(editPhotoDraft[slot].previewUrl); } catch { /* ignore */ }
    }
    const previewUrl = URL.createObjectURL(processed.blob);
    editPhotoDraft[slot] = {
      blob: processed.blob,
      contentType: processed.contentType,
      remove: false,
      previewUrl,
    };
    renderEditPhotoSlot(
      slot,
      previewUrl,
      `Ready: 800×800 ${processed.label} · ${formatKb(processed.sizeBytes)}`,
      true
    );
  } catch (err) {
    statusEl.textContent = err?.message || "Could not process photo.";
  }
}

async function uploadHealingPhoto(itemId, slot, blob, contentType) {
  const res = await fetch(`${getApiBase()}/api/healing/${itemId}/photo/${slot}`, {
    method: "PUT",
    headers: {
      Authorization: "Bearer " + state.token,
      "Content-Type": contentType,
    },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    clearSession();
    showLockGate("Your session expired. Please enter your passcode again.");
  }
  if (!res.ok) return { ok: false, error: data.error || "Could not upload photo." };
  if (data.v) {
    await putBlobInPhotoCache(itemId, slot, data.v, blob, contentType);
  }
  return { ok: true, data };
}

async function deleteHealingPhoto(itemId, slot) {
  const res = await apiRequest(`/api/healing/${itemId}/photo/${slot}`, { method: "DELETE" });
  if (res.ok) {
    await deleteCachedHealingPhotos(itemId, slot);
  }
  return res;
}

async function saveAllForOffline(statusEl, triggerBtn) {
  if (triggerBtn) triggerBtn.disabled = true;
  if (statusEl) statusEl.textContent = "Caching photos & sounds…";
  try {
    let photoCount = 0;
    const activeItems = state.healing.filter((it) => it.title || it.dream || it.outcome || it.dreamImageV || it.outcomeImageV);
    for (const item of activeItems) {
      if (item.dreamImageV) {
        const u = await getHealingPhotoUrl(item.id, "dream", item.dreamImageV);
        if (u) photoCount += 1;
      }
      if (item.outcomeImageV) {
        const u = await getHealingPhotoUrl(item.id, "outcome", item.outcomeImageV);
        if (u) photoCount += 1;
      }
    }
    let soundCount = 0;
    const soundCache = "caches" in window ? await caches.open(SOUND_CACHE_NAME).catch(() => null) : null;
    for (const name of PRACTICE_SOUND_NAMES) {
      const soundUrl = new URL(`../private/sounds/${name}.mp3.b64`, window.location.href).href;
      try {
        let ok = false;
        if (soundCache) {
          const hit = await soundCache.match(soundUrl);
          if (hit) {
            ok = true;
          } else {
            const resp = await fetch(soundUrl);
            if (resp.ok) {
              await soundCache.put(soundUrl, resp.clone());
              ok = true;
            }
          }
        } else {
          const resp = await fetch(soundUrl);
          ok = resp.ok;
        }
        if (ok) soundCount += 1;
      } catch { /* ignore individual sound failure */ }
    }
    const msg = `Saved ${photoCount} photo${photoCount === 1 ? "" : "s"} & ${soundCount} sounds offline`;
    if (statusEl) statusEl.textContent = msg;
    showToast(msg);
  } catch {
    if (statusEl) statusEl.textContent = "Offline save failed.";
    showToast("Could not save all files offline.");
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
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
  const filled = state.healing.filter((it) => it.title || it.dream || it.outcome || it.dreamImageV || it.outcomeImageV).length;
  $("healingCountLabel").textContent = `${total} slots (${filled} filled) · Max ${HEALING_MAX_ITEMS}`;
  $("addHealingBtn").disabled = total >= HEALING_MAX_ITEMS;

  // 1. Render Healing Hands (main list)
  const handsList = $("healingHandsList");
  handsList.textContent = "";

  state.healing.forEach((item, idx) => {
    const num = idx + 1;
    const isEmpty = !item.title && !item.dream && !item.outcome && !item.dreamImageV && !item.outcomeImageV;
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
    heading.appendChild(makeHealingNumberButton(item, num));
    heading.appendChild(document.createTextNode(" - "));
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

    body.appendChild(buildHealingImagesDropdown(item, num));

    const actions = el("div", { class: "healing-card-actions" });
    actions.appendChild(el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      onclick: () => openHealingEditModal(item, num),
    }, "Update"));
    actions.appendChild(el("button", {
      type: "button",
      class: "btn btn-ghost btn-sm",
      onclick: () => {
        if (!ciIsComplete(item)) { showToast("Fill in this item's Title, Dream and Outcome first."); return; }
        openCreateImagesForItem(item.id);
      },
    }, "🎨 Create images"));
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
    li.appendChild(makeHealingNumberButton(item, num, "quick-num-btn"));
    if (item.title) {
      titleBtn.appendChild(document.createTextNode(item.title));
    } else {
      titleBtn.appendChild(el("span", { class: "healing-empty-hint" }, "(Empty slot)"));
    }
    li.appendChild(titleBtn);

    quickList.appendChild(li);
  });
  if (typeof updatePracticeSetupSummary === "function") updatePracticeSetupSummary();
  if (typeof updateCreateImagesView === "function" && state.healingView === "create-images") updateCreateImagesView();

}


// ---------- Practice View (Timed Rapid Cycling + Drift-Free Audio Engine) ----------
const PRACTICE_PRESETS = {
  long: { label: "Long Meditation", itemSec: 300, halfwaySec: 150, itemCue: "gong", halfCue: "singing-bowl", legend: "3-beep start · Gong & Bowl" },
  hour: { label: "1 Hour", itemSec: 180, halfwaySec: 90, itemCue: "gong", halfCue: "singing-bowl", legend: "3-beep start · Gong & Bowl" },
  "1m": { label: "1 Min", itemSec: 60, halfwaySec: 30, itemCue: "gong", halfCue: "singing-bowl", legend: "3-beep start · Gong & Bowl" },
  "30s": { label: "30 Sec", itemSec: 30, halfwaySec: 15, itemCue: "gong", halfCue: "singing-bowl", legend: "3-beep start · Gong & Bowl" },
  "10s": { label: "10 Sec Rapid", itemSec: 10, halfwaySec: 5, itemCue: "bell-ring", halfCue: "sharp-bell", legend: "3-beep start · Bell & Sharp Bell" },
  "1s": { label: "1 Sec Rapid", itemSec: 1, halfwaySec: null, itemCue: "bell-ring", halfCue: null, ringOnFirst: true, legend: "3-beep start · 1 Ring/Item" },
};

const practiceState = {
  preset: "hour",
  running: false,
  paused: false,
  completed: false,
  items: [],
  schedule: [], // [{ item, startMs, halfwayMs, endMs, durationMs }]
  totalMs: 0,
  config: null,
  startPerfMs: 0,
  pausedElapsedMs: 0,
  firedCues: new Set(),
  rafId: null,
  backupTimerId: null,
  audioCtx: null,
  soundBuffers: new Map(),
  soundDataUrls: new Map(),
  htmlAudioPool: new Map(),
  unlockAudioEl: null,
  useHtmlAudio: false,
  wakeLock: null,
  lastRenderedKey: "",
};

function getActiveHealingItems() {
  return state.healing.filter((it) => it.title || it.dream || it.outcome || it.dreamImageV || it.outcomeImageV);
}

function getPracticeConfig() {
  if (practiceState.preset !== "custom") {
    return { ...PRACTICE_PRESETS[practiceState.preset] };
  }
  const mins = Math.max(0, Math.min(60, parseInt($("practiceCustomMin")?.value || "0", 10) || 0));
  const secs = Math.max(0, Math.min(59, parseInt($("practiceCustomSec")?.value || "0", 10) || 0));
  const itemSec = Math.max(1, mins * 60 + secs);
  const hasHalf = itemSec >= 2;
  const itemCue = itemSec >= 15 ? "gong" : "bell-ring";
  const halfCue = !hasHalf ? null : itemSec >= 15 ? "singing-bowl" : "sharp-bell";
  const legend = !hasHalf
    ? "3-beep start · 1 Ring/Item"
    : itemSec >= 15
    ? "3-beep start · Gong & Bowl"
    : "3-beep start · Bell & Sharp Bell";
  return {
    label: "Custom",
    itemSec,
    halfwaySec: hasHalf ? itemSec / 2 : null,
    itemCue,
    halfCue,
    ringOnFirst: !hasHalf,
    legend,
  };
}

function buildPracticeSchedule(items, config, speedUp) {
  const countdownMs = 3000;
  let cursorMs = countdownMs;
  const baseMs = config.itemSec * 1000;
  const floorMs = Math.max(1000, Math.round(baseMs * 0.25));
  const schedule = [];

  for (let i = 0; i < items.length; i++) {
    const durMs = speedUp
      ? Math.max(floorMs, Math.round(baseMs * Math.pow(0.92, i)))
      : baseMs;
    const halfwayMs = config.halfwaySec !== null && durMs >= 2000
      ? cursorMs + Math.round(durMs / 2)
      : null;
    schedule.push({
      index: i,
      item: items[i],
      startMs: cursorMs,
      halfwayMs,
      endMs: cursorMs + durMs,
      durationMs: durMs,
    });
    cursorMs += durMs;
  }
  return { schedule, totalMs: cursorMs, countdownMs };
}

function formatDurationHuman(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

function formatClockMmSs(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function updatePracticeSetupSummary() {
  const active = getActiveHealingItems();
  const cfg = getPracticeConfig();
  const speedUp = !!$("practiceSpeedUpToggle")?.checked;
  const { totalMs } = buildPracticeSchedule(active, cfg, speedUp);

  if ($("practiceActiveSummary")) {
    $("practiceActiveSummary").textContent = active.length > 0
      ? `${active.length} active item${active.length === 1 ? "" : "s"} in your list order (empty slots skipped).`
      : "Add at least one item in the Cycling List before starting Practice.";
  }
  if ($("practiceTotalDuration")) {
    $("practiceTotalDuration").textContent = active.length > 0 ? formatDurationHuman(totalMs) : "0s";
  }
  if ($("practiceCueLegend")) {
    $("practiceCueLegend").textContent = cfg.legend;
  }
  if ($("practiceStartBtn")) {
    $("practiceStartBtn").disabled = active.length === 0;
  }
}

// iOS/Safari unlock: must run synchronously inside the tap, before any await.
const SILENT_WAV_URI = "data:audio/wav;base64,UklGRiQ4AQAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YRAAAAABAQEBAQEBAQEBAQEBAQEBAQ==";

function unlockPracticeAudioSync() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (AudioCtx) {
    try {
      if (!practiceState.audioCtx) {
        practiceState.audioCtx = new AudioCtx();
        practiceState.audioCtx.addEventListener("statechange", () => {
          const st = practiceState.audioCtx.state;
          if (st !== "running" && practiceState.running && !practiceState.paused) {
            practiceState.audioCtx.resume().catch(() => {});
          }
        });
      }
      const ctx = practiceState.audioCtx;
      if (ctx.state !== "running") {
        try { ctx.resume(); } catch { /* ignore */ }
      }
      // A short silent buffer (not 1 sample) reliably unlocks iOS output.
      const silent = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.05), ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch { /* ignore */ }
  }
  // Playing a silent HTMLAudio element inside the gesture also unlocks the iOS audio session.
  try {
    if (!practiceState.unlockAudioEl) {
      const elx = new Audio(SILENT_WAV_URI);
      elx.setAttribute("playsinline", "");
      elx.preload = "auto";
      practiceState.unlockAudioEl = elx;
    }
    const pr = practiceState.unlockAudioEl.play();
    if (pr && pr.catch) pr.catch(() => {});
  } catch { /* ignore */ }
}

async function resumePracticeAudioContext() {
  const ctx = practiceState.audioCtx;
  if (!ctx || ctx.state === "running") return;
  try { await ctx.resume(); } catch { /* ignore */ }
}

async function ensurePracticeAudioReady() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    practiceState.useHtmlAudio = true;
  }
  await resumePracticeAudioContext();

  const soundCache = "caches" in window ? await caches.open(SOUND_CACHE_NAME).catch(() => null) : null;
  await Promise.all(
    PRACTICE_SOUND_NAMES.map(async (name) => {
      if (practiceState.soundBuffers.has(name) || practiceState.soundDataUrls.has(name)) return;
      const soundUrl = new URL("../private/sounds/" + name + ".mp3.b64", window.location.href).href;
      try {
        let resp = soundCache ? await soundCache.match(soundUrl) : null;
        if (!resp) {
          resp = await fetch(soundUrl);
          if (resp.ok && soundCache) {
            await soundCache.put(soundUrl, resp.clone()).catch(() => {});
          }
        }
        if (resp && resp.ok) {
          const b64Text = (await resp.text()).trim();
          practiceState.soundDataUrls.set(name, "data:audio/mpeg;base64," + b64Text);
          if (practiceState.audioCtx) {
            try {
              const bin = atob(b64Text);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              const decoded = await practiceState.audioCtx.decodeAudioData(bytes.buffer.slice(0));
              practiceState.soundBuffers.set(name, decoded);
            } catch { /* HTMLAudio fallback below */ }
          }
        }
      } catch { /* fallback tone handles missing sound */ }
    })
  );
  const allDecoded = PRACTICE_SOUND_NAMES.every((n) => practiceState.soundBuffers.has(n));
  practiceState.useHtmlAudio = !practiceState.audioCtx || !allDecoded;
  await resumePracticeAudioContext();
}

function playHtmlAudioCue(cueName) {
  const url = practiceState.soundDataUrls.get(cueName);
  if (!url) return false;
  try {
    if (!practiceState.htmlAudioPool.has(cueName)) practiceState.htmlAudioPool.set(cueName, []);
    const pool = practiceState.htmlAudioPool.get(cueName);
    let elx = pool.find((x) => x.paused || x.ended);
    if (!elx) {
      if (pool.length >= 3) {
        elx = pool[0];
      } else {
        elx = new Audio(url);
        elx.setAttribute("playsinline", "");
        elx.preload = "auto";
        pool.push(elx);
      }
    }
    try { elx.currentTime = 0; } catch { /* ignore */ }
    const pr = elx.play();
    if (pr && pr.catch) pr.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function playPracticeCue(cueName, meta = {}) {
  const elapsedMs = Math.round(practiceState.running ? performance.now() - practiceState.startPerfMs : 0);
  if (!Array.isArray(window.__PRACTICE_EVENTS__)) window.__PRACTICE_EVENTS__ = [];
  const ev = { cue: cueName, elapsedMs, ...meta };
  window.__PRACTICE_EVENTS__.push(ev);

  const ctx = practiceState.audioCtx;
  if (ctx && ctx.state !== "running") {
    try { ctx.resume(); } catch { /* ignore */ }
  }
  const buf = practiceState.soundBuffers.get(cueName);
  if (ctx && buf && !practiceState.useHtmlAudio) {
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      ev.output = "webaudio";
      ev.ctxState = ctx.state;
      if (!Array.isArray(window.__PRACTICE_AUDIO_LOG__)) window.__PRACTICE_AUDIO_LOG__ = [];
      window.__PRACTICE_AUDIO_LOG__.push({ cue: cueName, ctxState: ctx.state, output: "webaudio" });
      return;
    } catch { /* fall through */ }
  }
  if (playHtmlAudioCue(cueName)) {
    ev.output = "htmlaudio";
    return;
  }
  if (!ctx) return;
  // Gentle Web Audio fallback tone if the sound file wasn't loaded
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = cueName === "gong" ? 130 : cueName === "singing-bowl" ? 294 : cueName === "completion" ? 523 : 660;
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    ev.output = "tone";
  } catch { /* ignore */ }
}

async function requestPracticeWakeLock() {
  if (!("wakeLock" in navigator) || !navigator.wakeLock?.request) return;
  try {
    practiceState.wakeLock = await navigator.wakeLock.request("screen");
    practiceState.wakeLock.addEventListener("release", () => {
      practiceState.wakeLock = null;
    });
  } catch { /* ignore unsupported/denied */ }
}

function releasePracticeWakeLock() {
  if (practiceState.wakeLock) {
    try { practiceState.wakeLock.release(); } catch { /* ignore */ }
    practiceState.wakeLock = null;
  }
}

function renderPracticeActiveItem(entry, phase) {
  const renderKey = `${entry.index}:${phase}:${entry.item.id}`;
  if (practiceState.lastRenderedKey === renderKey) return;
  practiceState.lastRenderedKey = renderKey;

  const isOutcome = phase === "outcome";
  $("practiceItemCounter").textContent = `Item ${entry.index + 1} of ${practiceState.schedule.length}`;
  const pill = $("practicePhasePill");
  pill.textContent = isOutcome ? "Outcome" : "Dream";
  pill.classList.toggle("is-outcome", isOutcome);
  $("practiceItemTitle").textContent = entry.item.title || `Item #${entry.index + 1}`;

  const captionText = isOutcome ? (entry.item.outcome || "") : (entry.item.dream || "");
  $("practicePhaseCaption").textContent = captionText;

  const imgEl = $("practicePhotoImg");
  const fallbackEl = $("practicePhotoFallback");
  const version = isOutcome ? entry.item.outcomeImageV : entry.item.dreamImageV;

  if (version) {
    imgEl.hidden = true;
    fallbackEl.hidden = false;
    fallbackEl.textContent = "Loading photo…";
    getHealingPhotoUrl(entry.item.id, isOutcome ? "outcome" : "dream", version).then((objUrl) => {
      if (practiceState.lastRenderedKey !== renderKey) return;
      if (objUrl) {
        imgEl.src = objUrl;
        imgEl.alt = `${entry.item.title || "Item"} — ${isOutcome ? "Outcome" : "Dream"}`;
        imgEl.hidden = false;
        fallbackEl.hidden = true;
      } else {
        imgEl.hidden = true;
        fallbackEl.hidden = false;
        fallbackEl.textContent = captionText || (isOutcome ? "Visualize the fulfilled Outcome" : "Visualize your Dream");
      }
    });
  } else {
    imgEl.hidden = true;
    imgEl.removeAttribute("src");
    fallbackEl.hidden = false;
    fallbackEl.textContent = captionText || (isOutcome ? "Visualize the fulfilled Outcome" : "Visualize your Dream");
  }
}

function tickPracticeSession() {
  if (!practiceState.running || practiceState.paused) return;

  const elapsedMs = performance.now() - practiceState.startPerfMs;
  const { schedule, totalMs, config } = practiceState;

  // Progress bar & remaining session time
  const pct = Math.max(0, Math.min(100, (elapsedMs / totalMs) * 100));
  $("practiceProgressFill").style.width = pct.toFixed(2) + "%";
  $("practiceTimeRemaining").textContent = formatClockMmSs(Math.max(0, totalMs - elapsedMs));

  // 1. Countdown phase (0..3000ms)
  if (elapsedMs < 3000) {
    $("practiceCountdownView").hidden = false;
    $("practiceActiveView").hidden = true;
    $("practiceCompleteView").hidden = true;
    $("practiceStageControls").hidden = false;

    const secIdx = Math.min(2, Math.floor(elapsedMs / 1000)); // 0, 1, 2
    $("practiceCountdownNum").textContent = String(3 - secIdx);
    $("practiceItemCounter").textContent = "Get Ready";

    for (let b = 0; b <= secIdx; b++) {
      const key = "beep-" + b;
      if (!practiceState.firedCues.has(key)) {
        practiceState.firedCues.add(key);
        playPracticeCue("countdown-beep", { phase: "countdown", beep: b + 1 });
      }
    }
    return;
  }

  // Ensure all countdown beeps are marked fired
  practiceState.firedCues.add("beep-0");
  practiceState.firedCues.add("beep-1");
  practiceState.firedCues.add("beep-2");

  // 2. Completion phase
  if (elapsedMs >= totalMs) {
    if (!practiceState.firedCues.has("completion")) {
      practiceState.firedCues.add("completion");
      playPracticeCue("completion", { phase: "complete" });
    }
    practiceState.running = false;
    practiceState.completed = true;
    clearPracticeTimers();
    releasePracticeWakeLock();
    $("practiceCountdownView").hidden = true;
    $("practiceActiveView").hidden = true;
    $("practiceCompleteView").hidden = false;
    $("practiceStageControls").hidden = true;
    $("practiceItemCounter").textContent = "Complete";
    $("practiceTimeRemaining").textContent = "00:00";
    $("practiceProgressFill").style.width = "100%";
    $("practiceCompleteSub").textContent = `You cycled through ${schedule.length} item${schedule.length === 1 ? "" : "s"} (${formatDurationHuman(totalMs)}).`;
    return;
  }

  // 3. Active item phase
  $("practiceCountdownView").hidden = true;
  $("practiceActiveView").hidden = false;
  $("practiceCompleteView").hidden = true;
  $("practiceStageControls").hidden = false;

  let current = schedule[schedule.length - 1];
  for (let i = 0; i < schedule.length; i++) {
    if (elapsedMs < schedule[i].endMs) {
      current = schedule[i];
      break;
    }
  }

  // Fire item start cue (for item > 0, or item 0 when ringOnFirst is true)
  if ((current.index > 0 || config.ringOnFirst) && elapsedMs >= current.startMs) {
    const startKey = "item-start-" + current.index;
    if (!practiceState.firedCues.has(startKey)) {
      practiceState.firedCues.add(startKey);
      playPracticeCue(config.itemCue, { phase: "dream", itemIndex: current.index });
    }
  }

  // Determine Dream vs Outcome phase
  let phase = "dream";
  if (current.halfwayMs !== null && elapsedMs >= current.halfwayMs) {
    phase = "outcome";
    const halfKey = "item-half-" + current.index;
    if (!practiceState.firedCues.has(halfKey)) {
      practiceState.firedCues.add(halfKey);
      if (config.halfCue) {
        playPracticeCue(config.halfCue, { phase: "outcome", itemIndex: current.index });
      }
    }
  }

  renderPracticeActiveItem(current, phase);
  const itemRemMs = Math.max(0, current.endMs - elapsedMs);
  $("practiceItemTimer").textContent = `Item time left: ${formatClockMmSs(itemRemMs)}`;
}

function clearPracticeTimers() {
  if (practiceState.rafId !== null) {
    cancelAnimationFrame(practiceState.rafId);
    practiceState.rafId = null;
  }
  if (practiceState.backupTimerId !== null) {
    clearInterval(practiceState.backupTimerId);
    practiceState.backupTimerId = null;
  }
}

function startPracticeLoop() {
  clearPracticeTimers();
  const loop = () => {
    if (!practiceState.running || practiceState.paused) return;
    tickPracticeSession();
    if (practiceState.running && !practiceState.paused) {
      practiceState.rafId = requestAnimationFrame(loop);
    }
  };
  practiceState.rafId = requestAnimationFrame(loop);
  // Backup timer keeps audio cues firing even if rAF is throttled
  practiceState.backupTimerId = setInterval(() => {
    if (practiceState.running && !practiceState.paused) tickPracticeSession();
  }, 50);
}

async function startPracticeSession() {
  const active = getActiveHealingItems();
  if (active.length === 0) {
    showToast("Add at least one item in the Cycling List first.");
    return;
  }
  pauseArchiveRecordings();
  // Unlock Web Audio synchronously within the Play tap, before any await.
  unlockPracticeAudioSync();
  const audioPrep = ensurePracticeAudioReady();

  const config = getPracticeConfig();
  const speedUp = !!$("practiceSpeedUpToggle")?.checked;
  const { schedule, totalMs } = buildPracticeSchedule(active, config, speedUp);

  // Preload active item photos in background so switches are instantaneous
  for (const it of active) {
    if (it.dreamImageV) getHealingPhotoUrl(it.id, "dream", it.dreamImageV).catch(() => {});
    if (it.outcomeImageV) getHealingPhotoUrl(it.id, "outcome", it.outcomeImageV).catch(() => {});
  }

  await audioPrep;
  await resumePracticeAudioContext();

  window.__PRACTICE_EVENTS__ = [];
  practiceState.items = active;
  practiceState.schedule = schedule;
  practiceState.totalMs = totalMs;
  practiceState.config = config;
  practiceState.running = true;
  practiceState.paused = false;
  practiceState.completed = false;
  practiceState.firedCues = new Set();
  practiceState.lastRenderedKey = "";
  practiceState.startPerfMs = performance.now();
  practiceState.pausedElapsedMs = 0;

  $("practicePauseBtn").textContent = "⏸ Pause";
  $("practiceStageOverlay").hidden = false;
  requestPracticeWakeLock();
  tickPracticeSession();
  startPracticeLoop();
}

function togglePracticePause() {
  if (!practiceState.running) return;
  if (!practiceState.paused) {
    practiceState.paused = true;
    practiceState.pausedElapsedMs = performance.now() - practiceState.startPerfMs;
    clearPracticeTimers();
    $("practicePauseBtn").textContent = "▶ Resume";
  } else {
    unlockPracticeAudioSync();
    practiceState.paused = false;
    practiceState.startPerfMs = performance.now() - practiceState.pausedElapsedMs;
    $("practicePauseBtn").textContent = "⏸ Pause";
    tickPracticeSession();
    startPracticeLoop();
  }
}

function jumpPracticeItem(delta) {
  if (!practiceState.running || practiceState.schedule.length === 0) return;
  const elapsedMs = practiceState.paused
    ? practiceState.pausedElapsedMs
    : performance.now() - practiceState.startPerfMs;

  let curIdx = 0;
  for (let i = 0; i < practiceState.schedule.length; i++) {
    if (elapsedMs >= practiceState.schedule[i].startMs) curIdx = i;
  }
  const targetIdx = Math.max(0, Math.min(practiceState.schedule.length - 1, curIdx + delta));
  const targetStartMs = practiceState.schedule[targetIdx].startMs;

  // Mark cues before targetIdx as fired, clear targetIdx and later so they play cleanly
  practiceState.firedCues = new Set(["beep-0", "beep-1", "beep-2"]);
  for (let i = 0; i < targetIdx; i++) {
    practiceState.firedCues.add("item-start-" + i);
    practiceState.firedCues.add("item-half-" + i);
  }
  practiceState.lastRenderedKey = "";

  if (practiceState.paused) {
    practiceState.pausedElapsedMs = targetStartMs;
    practiceState.startPerfMs = performance.now() - targetStartMs;
    renderPracticeActiveItem(practiceState.schedule[targetIdx], "dream");
    $("practiceProgressFill").style.width = ((targetStartMs / practiceState.totalMs) * 100).toFixed(2) + "%";
    $("practiceTimeRemaining").textContent = formatClockMmSs(practiceState.totalMs - targetStartMs);
  } else {
    practiceState.startPerfMs = performance.now() - targetStartMs;
    tickPracticeSession();
  }
}

function stopPracticeSession() {
  practiceState.running = false;
  practiceState.paused = false;
  practiceState.completed = false;
  practiceState.lastRenderedKey = "";
  clearPracticeTimers();
  releasePracticeWakeLock();
  if ($("practiceStageOverlay")) $("practiceStageOverlay").hidden = true;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && practiceState.running && !practiceState.paused) {
    requestPracticeWakeLock();
    resumePracticeAudioContext();
  }
});


// ---------- Cycling List: collapsible images, move-to-position ----------
const healingImagesExpanded = new Set();

function buildHealingPhotosStack(item, num) {
  const photosStack = el("div", { class: "healing-photos-stack" });
  for (const [slot, labelText, version] of [
    ["dream", "Dream", item.dreamImageV],
    ["outcome", "Outcome", item.outcomeImageV],
  ]) {
    const fig = el("figure", { class: "healing-photo-figure", dataset: { slot } });
    const frame = el("div", { class: "healing-photo-frame" });
    if (version) {
      const loadingHint = el("div", { class: "healing-photo-empty" }, "Loading photo…");
      frame.appendChild(loadingHint);
      getHealingPhotoUrl(item.id, slot, version).then((objUrl) => {
        if (!frame.isConnected) return;
        frame.textContent = "";
        if (objUrl) {
          frame.appendChild(el("img", {
            src: objUrl,
            alt: (item.title || "Item " + num) + " — " + labelText,
            loading: "lazy",
          }));
        } else {
          frame.appendChild(el("div", { class: "healing-photo-empty" }, labelText + " photo unavailable"));
        }
      });
    } else {
      const emptyBox = el("div", { class: "healing-photo-empty" });
      emptyBox.appendChild(el("span", { class: "healing-photo-empty-icon", "aria-hidden": "true" }, "🖼"));
      emptyBox.appendChild(document.createTextNode("No " + labelText + " photo yet — tap Update to add"));
      frame.appendChild(emptyBox);
    }
    fig.appendChild(frame);
    fig.appendChild(el("figcaption", { class: "healing-photo-caption" }, labelText));
    photosStack.appendChild(fig);
  }
  return photosStack;
}

function buildHealingImagesDropdown(item, num) {
  const photoCount = (item.dreamImageV ? 1 : 0) + (item.outcomeImageV ? 1 : 0);
  const wrap = el("div", { class: "healing-images-dropdown" });
  const panelId = "healingImages-" + item.id;
  const toggle = el("button", {
    type: "button",
    class: "healing-images-toggle",
    "aria-controls": panelId,
  });
  const panel = el("div", { class: "healing-images-panel", id: panelId });
  const render = () => {
    const open = healingImagesExpanded.has(item.id);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = "";
    toggle.appendChild(el("span", { class: "healing-images-caret", "aria-hidden": "true" }, open ? "▾" : "▸"));
    toggle.appendChild(document.createTextNode(" Images" + (photoCount ? " (" + photoCount + ")" : "")));
    panel.hidden = !open;
    if (open && !panel.dataset.loaded) {
      panel.dataset.loaded = "1";
      panel.appendChild(buildHealingPhotosStack(item, num));
    }
  };
  toggle.addEventListener("click", () => {
    if (healingImagesExpanded.has(item.id)) healingImagesExpanded.delete(item.id);
    else healingImagesExpanded.add(item.id);
    render();
  });
  render();
  wrap.appendChild(toggle);
  wrap.appendChild(panel);
  return wrap;
}

function setAllHealingImages(expand) {
  healingImagesExpanded.clear();
  if (expand) for (const it of state.healing) healingImagesExpanded.add(it.id);
  renderHealing();
}

function makeHealingNumberButton(item, num, extraClass = "") {
  return el("button", {
    type: "button",
    class: "healing-num-btn" + (extraClass ? " " + extraClass : ""),
    "aria-label": "Item " + num + ". Tap to move to another position",
    title: "Tap to move to another position",
    onclick: (e) => {
      e.stopPropagation();
      openMoveItemModal(item.id);
    },
  }, "#" + num);
}

let moveItemTargetId = "";

function openMoveItemModal(id) {
  const idx = state.healing.findIndex((it) => it.id === id);
  if (idx === -1) return;
  const item = state.healing[idx];
  const n = state.healing.length;
  moveItemTargetId = id;
  $("moveItemText").textContent = "“" + (item.title || "Empty slot") + "” is now #" + (idx + 1) + ". Type the position you want (1–" + n + ").";
  $("moveItemLabel").textContent = "New position (1–" + n + ")";
  $("moveItemInput").max = String(n);
  $("moveItemInput").value = String(idx + 1);
  $("moveItemMsg").textContent = "";
  $("moveItemOverlay").hidden = false;
  setTimeout(() => { $("moveItemInput").focus(); $("moveItemInput").select(); }, 40);
}

function closeMoveItemModal() {
  $("moveItemOverlay").hidden = true;
  moveItemTargetId = "";
}

async function submitMoveItem(e) {
  e.preventDefault();
  const n = state.healing.length;
  const idx = state.healing.findIndex((it) => it.id === moveItemTargetId);
  const target = parseInt($("moveItemInput").value, 10);
  if (idx === -1) { closeMoveItemModal(); return; }
  if (!Number.isInteger(target) || target < 1 || target > n) {
    $("moveItemMsg").textContent = "Enter a position from 1 to " + n + ".";
    return;
  }
  closeMoveItemModal();
  if (target === idx + 1) return;
  const ids = state.healing.map((it) => it.id);
  const [moved] = ids.splice(idx, 1);
  ids.splice(target - 1, 0, moved);
  await reorderHealing(ids);
  showToast("Moved to #" + target);
}

// ---------- Create Images (prompt builder) ----------
const CI_STYLE_KEY = "jacobsHealingImageStyle";
const CI_STYLES = {
  realistic: { name: "Realistic", wording: "photorealistic, with natural lighting, true-to-life colors and fine detail" },
  cartoon: { name: "Cartoon", wording: "a cartoon illustration with clean outlines, simple shapes and bright colors" },
  dreamlike: { name: "Dream-like", wording: "dream-like, with soft glowing light, gentle haze and a dreamy atmosphere" },
  painting: { name: "Colorful painting", wording: "a colorful painting with visible brush strokes and rich, vivid colors" },
};
const CI_URL_LIMIT = 6000;
const CI_MIN_COMPLETE = 20;
const ciState = { style: "realistic", refUrl: "", singleId: "" };

function ciIsComplete(it) {
  return !!(it && String(it.title || "").trim() && String(it.dream || "").trim() && String(it.outcome || "").trim());
}

function ciCompleteEntries() {
  return state.healing.map((item, idx) => ({ item, num: idx + 1 })).filter((e) => ciIsComplete(e.item));
}

function ciOneLine(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function buildImagePrompt(entries) {
  const style = CI_STYLES[ciState.style] || CI_STYLES.realistic;
  const hasRef = !!ciState.refUrl;
  const count = entries.length * 2;
  const lines = [];
  lines.push("Please create " + count + " square 1:1 image" + (count === 1 ? "" : "s") + ".");
  lines.push("");
  lines.push("Style: " + style.name + " — " + style.wording + ".");
  if (hasRef) {
    lines.push("Main character(s): use the person or people in the attached reference photo as the main character(s) in every image.");
  } else {
    lines.push("Main character: a generic person, the same person in every image.");
  }
  lines.push("Keep the same main character(s) and the same style consistent across all images.");
  lines.push("For each item below, create two images: a Dream scene based on the Dream text, and an Outcome scene based on the Outcome text.");
  lines.push("Label or name each image with its number, for example \"Item 1 Dream\" and \"Item 1 Outcome\".");
  for (const { item, num } of entries) {
    lines.push("");
    lines.push("Item " + num + ": " + ciOneLine(item.title));
    lines.push("Item " + num + " Dream: " + ciOneLine(item.dream));
    lines.push("Item " + num + " Outcome: " + ciOneLine(item.outcome));
  }
  return lines.join("\n");
}

function setCiDisabledLook(btn, disabled) {
  if (!btn) return;
  btn.setAttribute("aria-disabled", String(disabled));
  btn.classList.toggle("is-locked", disabled);
}

function showCiNotice() {
  $("ciNoticeOverlay").hidden = false;
  setTimeout(() => $("ciNoticeOkBtn").focus(), 30);
}

function updateCreateImagesView() {
  if (!$("healingCreateImagesView")) return;
  for (const input of document.querySelectorAll('input[name="ciStyle"]')) {
    input.checked = input.value === ciState.style;
  }
  const complete = ciCompleteEntries();
  const ready = complete.length >= CI_MIN_COMPLETE;
  $("ciProgress").textContent = Math.min(complete.length, CI_MIN_COMPLETE) + " of " + CI_MIN_COMPLETE + " complete"
    + (complete.length > CI_MIN_COMPLETE ? " (" + complete.length + " complete in total)" : "");
  $("ciFullPrompt").value = complete.length ? buildImagePrompt(complete) : "No complete items yet. An item is complete when its Title, Dream and Outcome are all filled in.";
  for (const id of ["ciCopyFullBtn", "ciSendFullBtn", "ciBatchToggleBtn"]) setCiDisabledLook($(id), !ready);

  const batchList = $("ciBatchList");
  batchList.textContent = "";
  for (let i = 0; i < complete.length; i += 5) {
    const chunk = complete.slice(i, i + 5);
    const label = "Items " + chunk[0].num + "–" + chunk[chunk.length - 1].num + " (" + chunk.length * 2 + " images)";
    batchList.appendChild(el("button", {
      type: "button",
      class: "btn btn-ghost btn-sm",
      onclick: () => copyPromptText(buildImagePrompt(chunk), "Copied " + label),
    }, "Copy " + label));
  }
  if (!ready) batchList.hidden = true;

  const sel = $("ciSingleSelect");
  const prev = ciState.singleId;
  sel.textContent = "";
  state.healing.forEach((item, idx) => {
    const opt = el("option", { value: item.id }, "#" + (idx + 1) + " " + (item.title || "(Empty slot)") + (ciIsComplete(item) ? "" : " — incomplete"));
    sel.appendChild(opt);
  });
  if (prev && state.healing.some((it) => it.id === prev)) sel.value = prev;
  else if (state.healing.length) ciState.singleId = sel.value;
  updateCiSingle();

  $("ciRefNote").hidden = !ciState.refUrl;
}

function updateCiSingle() {
  const item = state.healing.find((it) => it.id === ciState.singleId);
  const idx = state.healing.indexOf(item);
  const ok = ciIsComplete(item);
  $("ciSinglePrompt").value = ok
    ? buildImagePrompt([{ item, num: idx + 1 }])
    : "This item is not complete yet. Fill in its Title, Dream and Outcome to create its prompt.";
  $("ciCopySingleBtn").disabled = !ok;
  $("ciSendSingleBtn").disabled = !ok;
  $("ciSingleHint").textContent = ok ? "Single-item prompts make 2 images." : "";
}

async function copyPromptText(text, okMsg = "Prompt copied") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      showToast(ok ? okMsg : "Could not copy. Select the prompt text and copy it.");
      return ok;
    } catch {
      showToast("Could not copy. Select the prompt text and copy it.");
      return false;
    }
  }
}

async function sendPromptToGrok(text) {
  const tooLong = encodeURIComponent(text).length > CI_URL_LIMIT;
  const url = tooLong ? "https://grok.com/" : "https://grok.com/?q=" + encodeURIComponent(text);
  const win = window.open(url, "_blank");
  if (win) { try { win.opener = null; } catch { /* ignore */ } }
  if (tooLong) {
    await copyPromptText(text, "Prompt copied, paste it into Grok");
  } else if (ciState.refUrl) {
    showToast("Attach your reference photo in Grok");
  }
  if (!win) showToast("Pop-up blocked. Use Copy prompt, then open grok.com.");
}

function fullListGuard(action) {
  if (ciCompleteEntries().length < CI_MIN_COMPLETE) {
    showCiNotice();
    return;
  }
  action();
}

function openCreateImagesForItem(id) {
  ciState.singleId = id;
  closeHealingEditModal();
  setHealingView("create-images");
  const card = $("ciSingleSelect");
  if (card) card.scrollIntoView({ block: "center" });
}

function clearCreateImagesReference() {
  if (ciState.refUrl) {
    try { URL.revokeObjectURL(ciState.refUrl); } catch { /* ignore */ }
  }
  ciState.refUrl = "";
  const prev = $("ciRefPreview");
  if (prev) {
    prev.textContent = "";
    prev.appendChild(el("span", { class: "photo-placeholder-text" }, "No photo"));
  }
  if ($("ciRefInput")) $("ciRefInput").value = "";
  if ($("ciRefRemoveBtn")) $("ciRefRemoveBtn").hidden = true;
  if ($("ciRefNote")) $("ciRefNote").hidden = true;
}

function wireCreateImagesAndMove() {
  try {
    const saved = localStorage.getItem(CI_STYLE_KEY);
    if (saved && CI_STYLES[saved]) ciState.style = saved;
  } catch { /* ignore */ }

  for (const input of document.querySelectorAll('input[name="ciStyle"]')) {
    input.addEventListener("change", () => {
      if (!input.checked || !CI_STYLES[input.value]) return;
      ciState.style = input.value;
      try { localStorage.setItem(CI_STYLE_KEY, ciState.style); } catch { /* ignore */ }
      updateCreateImagesView();
    });
  }

  $("ciRefInput").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (ciState.refUrl) { try { URL.revokeObjectURL(ciState.refUrl); } catch { /* ignore */ } }
    ciState.refUrl = URL.createObjectURL(file);
    const prev = $("ciRefPreview");
    prev.textContent = "";
    prev.appendChild(el("img", { src: ciState.refUrl, alt: "Reference photo preview" }));
    $("ciRefRemoveBtn").hidden = false;
    updateCreateImagesView();
  });
  $("ciRefRemoveBtn").addEventListener("click", () => {
    clearCreateImagesReference();
    updateCreateImagesView();
  });

  $("ciCopyFullBtn").addEventListener("click", () => fullListGuard(() => copyPromptText($("ciFullPrompt").value)));
  $("ciSendFullBtn").addEventListener("click", () => fullListGuard(() => sendPromptToGrok($("ciFullPrompt").value)));
  $("ciBatchToggleBtn").addEventListener("click", () => fullListGuard(() => {
    const list = $("ciBatchList");
    list.hidden = !list.hidden;
    $("ciBatchToggleBtn").setAttribute("aria-expanded", String(!list.hidden));
  }));
  $("ciSingleSelect").addEventListener("change", (e) => {
    ciState.singleId = e.target.value;
    updateCiSingle();
  });
  $("ciCopySingleBtn").addEventListener("click", () => copyPromptText($("ciSinglePrompt").value));
  $("ciSendSingleBtn").addEventListener("click", () => sendPromptToGrok($("ciSinglePrompt").value));
  $("ciNoticeOkBtn").addEventListener("click", () => { $("ciNoticeOverlay").hidden = true; });

  $("healingEditCreateImagesBtn").addEventListener("click", () => {
    const id = $("healingEditId").value;
    const item = state.healing.find((it) => it.id === id);
    if (!item) { showToast("Save this item first."); return; }
    const changed = $("healingTitleInput").value.trim() !== (item.title || "")
      || $("healingDreamInput").value.trim() !== (item.dream || "")
      || $("healingOutcomeInput").value.trim() !== (item.outcome || "");
    if (!ciIsComplete(item)) { showToast("Fill in this item's Title, Dream and Outcome first."); return; }
    openCreateImagesForItem(id);
    if (changed) showToast("Prompt uses the saved text. Save your changes first to include them.");
  });

  $("expandAllImagesBtn").addEventListener("click", () => setAllHealingImages(true));
  $("collapseAllImagesBtn").addEventListener("click", () => setAllHealingImages(false));

  $("moveItemForm").addEventListener("submit", submitMoveItem);
  $("moveItemCancelBtn").addEventListener("click", closeMoveItemModal);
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
  wireCreateImagesAndMove();

  $("healingViewSelect").addEventListener("change", (e) => {
    setHealingView(e.target.value);
  });
  $("addHealingBtn").addEventListener("click", () => openHealingEditModal(null));
  $("closeHealingEditBtn").addEventListener("click", closeHealingEditModal);
  $("healingEditCancelBtn").addEventListener("click", closeHealingEditModal);
  $("healingDreamPhotoInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handlePhotoFilePick("dream", file);
  });
  $("healingOutcomePhotoInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handlePhotoFilePick("outcome", file);
  });
  $("removeDreamPhotoBtn").addEventListener("click", () => {
    if (editPhotoDraft.dream.previewUrl) {
      try { URL.revokeObjectURL(editPhotoDraft.dream.previewUrl); } catch { /* ignore */ }
    }
    editPhotoDraft.dream = { blob: null, contentType: "", remove: true, previewUrl: "" };
    $("healingDreamPhotoInput").value = "";
    renderEditPhotoSlot("dream", "", "Will remove on Save", false);
  });
  $("removeOutcomePhotoBtn").addEventListener("click", () => {
    if (editPhotoDraft.outcome.previewUrl) {
      try { URL.revokeObjectURL(editPhotoDraft.outcome.previewUrl); } catch { /* ignore */ }
    }
    editPhotoDraft.outcome = { blob: null, contentType: "", remove: true, previewUrl: "" };
    $("healingOutcomePhotoInput").value = "";
    renderEditPhotoSlot("outcome", "", "Will remove on Save", false);
  });

  $("healingEditForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = $("healingEditId").value;
    $("healingEditMsg").textContent = "";
    $("healingEditSubmitBtn").disabled = true;
    const payload = {
      title: $("healingTitleInput").value.trim(),
      dream: $("healingDreamInput").value.trim(),
      outcome: $("healingOutcomeInput").value.trim(),
    };
    const res = editId
      ? await apiRequest(`/api/healing/${editId}`, { method: "PUT", body: JSON.stringify(payload) })
      : await apiRequest("/api/healing", { method: "POST", body: JSON.stringify(payload) });
    if (!res.ok) {
      $("healingEditSubmitBtn").disabled = false;
      $("healingEditMsg").textContent = res.data.error || "Could not save item.";
      return;
    }

    let savedItem = res.data.item;
    if (!editId) {
      state.healing = res.data.items || [...state.healing, savedItem];
    }

    // Upload or delete Dream / Outcome photos
    for (const slot of ["dream", "outcome"]) {
      const draft = editPhotoDraft[slot];
      if (draft.blob) {
        $("healingEditMsg").textContent = `Uploading ${slot} photo…`;
        const upRes = await uploadHealingPhoto(savedItem.id, slot, draft.blob, draft.contentType);
        if (!upRes.ok) {
          $("healingEditSubmitBtn").disabled = false;
          $("healingEditMsg").textContent = upRes.error;
          return;
        }
        if (upRes.data?.item) savedItem = upRes.data.item;
      } else if (draft.remove) {
        const delRes = await deleteHealingPhoto(savedItem.id, slot);
        if (delRes.ok && delRes.data?.item) savedItem = delRes.data.item;
      }
    }

    $("healingEditSubmitBtn").disabled = false;
    const idx = state.healing.findIndex((it) => it.id === savedItem.id);
    if (idx !== -1) state.healing[idx] = savedItem;
    showToast(editId ? "Item updated" : "Item added");
    closeHealingEditModal();
    renderHealing();
  });

  // Save for offline buttons
  $("healingOfflineBtn").addEventListener("click", () => {
    saveAllForOffline(null, $("healingOfflineBtn"));
  });
  $("practiceOfflineBtn").addEventListener("click", () => {
    saveAllForOffline($("practiceOfflineStatus"), $("practiceOfflineBtn"));
  });

  // Practice setup & stage controls
  for (const btn of document.querySelectorAll("#practicePresetGrid .preset-btn")) {
    btn.addEventListener("click", () => {
      practiceState.preset = btn.dataset.preset || "hour";
      for (const b of document.querySelectorAll("#practicePresetGrid .preset-btn")) {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      }
      $("practiceCustomRow").hidden = practiceState.preset !== "custom";
      updatePracticeSetupSummary();
    });
  }
  $("practiceCustomMin").addEventListener("input", updatePracticeSetupSummary);
  $("practiceCustomSec").addEventListener("input", updatePracticeSetupSummary);
  $("practiceSpeedUpToggle").addEventListener("change", updatePracticeSetupSummary);
  $("practiceStartBtn").addEventListener("click", startPracticeSession);
  $("practicePauseBtn").addEventListener("click", togglePracticePause);
  $("practiceBackBtn").addEventListener("click", () => jumpPracticeItem(-1));
  $("practiceSkipBtn").addEventListener("click", () => jumpPracticeItem(1));
  $("practiceStopBtn").addEventListener("click", stopPracticeSession);
  $("practiceDoneBtn").addEventListener("click", stopPracticeSession);
  $("practiceAgainBtn").addEventListener("click", startPracticeSession);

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
      deleteCachedHealingPhotos(id).catch(() => {});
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
