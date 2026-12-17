/* =========================================================
   網頁入口：瀏覽功能（所有人都會用到的部分）
   管理功能在 manage.js
   ========================================================= */
const CONFIG = {
  folder: "pages",        // 放網頁的資料夾（可以有子資料夾）
  imageFolder: "images",
  configFile: "portal.json",
  owner: "", repo: "", branch: ""   // 只有自訂網域才需要填
};
const DEFAULT_CFG = {title: "我的網頁入口", accent: "#d9480f", pinned: [], hidden: []};
let CFG = {...DEFAULT_CFG, pinned: [], hidden: []};

const $ = id => document.getElementById(id);
const LS = {
  get: k => localStorage.getItem("portal_" + k) || "",
  set: (k, v) => v ? localStorage.setItem("portal_" + k, v) : localStorage.removeItem("portal_" + k),
  getJSON: k => { try { return JSON.parse(localStorage.getItem("portal_" + k)); } catch(e){ return null; } },
  setJSON: (k, v) => { try { localStorage.setItem("portal_" + k, JSON.stringify(v)); } catch(e){} }
};
const escAttr = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escText = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cmp = (a, b) => a.localeCompare(b, "zh-Hant", {numeric: true});

/* ---------- 路徑小工具（rel = 相對於 pages/ 的路徑）---------- */
const parentOf = p => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
const baseName = p => p.slice(p.lastIndexOf("/") + 1);
const join = (dir, name) => dir ? `${dir}/${name}` : name;
const relPath = rel => `${CONFIG.folder}/${rel}`;
const depthOf = dir => dir ? dir.split("/").length + 1 : 1;   // 這個資料夾離 repo 根目錄幾層
const encPath = p => p.split("/").map(encodeURIComponent).join("/");
// 「多檔案網頁」：資料夾裡有 index.html，就把整個資料夾當成一個網頁顯示（在它自己裡面瀏覽時除外）
const asProj = it => !!it.project && (!!$("q").value.trim() || cwd !== it.project);
const pageUrl = it => new URL(encPath(asProj(it) ? relPath(it.project) + "/" : it.path), location.href).href;
const folderUrl = d => location.href.split("#")[0] + "#/" + encPath(d);

function toast(msg){
  $("toast").textContent = msg; $("toast").classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => $("toast").classList.remove("show"), 3500);
}
function ago(ms){
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "剛剛更新";
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前更新`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前更新`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前更新`;
  return new Date(ms).toLocaleDateString("zh-TW") + " 更新";
}

/* ---------- 偵測 repo ---------- */
function detectRepo(){
  let owner = LS.get("owner") || CONFIG.owner, repo = LS.get("repo") || CONFIG.repo;
  const host = location.hostname;
  if ((!owner || !repo) && host.endsWith(".github.io")){
    owner = owner || host.split(".")[0];
    const seg = location.pathname.split("/").filter(Boolean)[0];
    repo = repo || (seg && !seg.includes(".") ? decodeURIComponent(seg) : host);
  }
  return owner && repo ? {owner, repo} : null;
}
const isAdmin = () => document.body.classList.contains("admin");
const canManage = () => isAdmin() && !!LS.get("token");
const isMobile = () => matchMedia("(max-width:700px)").matches;
const isTouch = () => matchMedia("(hover:none)").matches;

/* ---------- 手機：長按卡片進入多選 ---------- */
let suppressClickUntil = 0;
// 長按完放開時會再觸發一次 click，要擋掉，不然剛選到的又會被取消
document.addEventListener("click", e => {
  if (Date.now() < suppressClickUntil){ e.stopPropagation(); e.preventDefault(); }
}, true);
// 長按觸發後畫面會重畫、原本的卡片被換掉，所以「手指放開」要在整個頁面上聽；放開後再擋 0.4 秒的 click
const endPress = () => { if (suppressClickUntil > Date.now() + 1000) suppressClickUntil = Date.now() + 400; };
document.addEventListener("pointerup", endPress, true);
document.addEventListener("pointercancel", endPress, true);
// 不重畫整個畫面，只把這張卡片打勾（重畫會讓所有網頁縮圖重新載入）
function longPressSelect(key, el){
  if (!selecting) setSelecting(true);
  SEL.add(key); el.classList.add("selected"); updateSelbar();
  if (navigator.vibrate) navigator.vibrate(15);
}
function addLongPress(el, key){
  let timer = null, sx = 0, sy = 0;
  const cancel = () => { clearTimeout(timer); timer = null; };
  el.addEventListener("pointerdown", e => {
    if (e.pointerType !== "touch" || !canManage() || selecting) return;
    if (!e.isPrimary){ cancel(); return; }   // 兩指縮放時不算長按
    sx = e.clientX; sy = e.clientY;
    timer = setTimeout(() => { timer = null; suppressClickUntil = Date.now() + 10000; longPressSelect(key, el); }, 480);
  });
  el.addEventListener("pointermove", e => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); });
  el.addEventListener("pointerup", cancel);
  el.addEventListener("pointercancel", cancel);   // 開始捲動畫面時會觸發這個
  // Android 長按會跳出系統選單，管理模式下擋掉
  el.addEventListener("contextmenu", e => { if (canManage() && isTouch()) e.preventDefault(); });
}

/* ---------- 縮圖：捲到附近才載入；手機上捲遠了就卸載，省記憶體和流量 ---------- */
const saveData = !!navigator.connection?.saveData;   // 手機開了「節省數據」就不載入網頁縮圖
const thumbIO = "IntersectionObserver" in window ? new IntersectionObserver(es => es.forEach(e => {
  const f = e.target;
  if (e.isIntersecting){ if (!f.dataset.on){ f.src = f.dataset.src; f.dataset.on = "1"; } }
  else if (isMobile() && f.dataset.on){ f.src = "about:blank"; delete f.dataset.on; }
}), {rootMargin: "600px 0px"}) : null;

/* ---------- GitHub API ---------- */
async function gh(path, opts = {}){
  const r = detectRepo();
  if (!r) throw new Error("偵測不到 repo");
  const headers = {Accept: "application/vnd.github+json"};
  const token = LS.get("token");
  if (token) headers.Authorization = `Bearer ${token}`;
  // no-store：避免瀏覽器把 API 結果快取 60 秒，拿到舊資料
  const res = await fetch(`https://api.github.com/repos/${r.owner}/${r.repo}${path}`, {cache: "no-store", ...opts, headers});
  if (!res.ok){
    let msg = "";
    try { msg = (await res.json()).message || ""; } catch(e){}
    if (res.status === 401) throw new Error("Token 無效或已過期，請重新產生一個");
    if (res.status === 403 && /personal access token/i.test(msg))
      throw new Error(`Token 沒有 ${r.owner}/${r.repo} 的寫入權限：請到 GitHub 的 Token 設定加入這個 repo，並把 Contents 設成 Read and write`);
    if (res.status === 403 && /rate limit/i.test(msg)) throw new Error("GitHub 讀取次數暫時用完了，請稍後再試");
    throw new Error(`${res.status} ${msg}`);
  }
  return res.status === 204 ? null : res.json();
}
const branch = () => CONFIG.branch;
const refQ = () => branch() ? `?ref=${encodeURIComponent(branch())}` : "";
async function getBranch(){
  if (CONFIG.branch) return CONFIG.branch;
  const r = detectRepo(), k = `branch:${r.owner}/${r.repo}`;
  let b = LS.get(k);
  if (!b){ b = (await gh("")).default_branch; LS.set(k, b); }
  return b;
}
// 一次讀出整個 repo 的檔案樹（只花 1 次 API）
async function getTree(){
  return (await gh(`/git/trees/${encodeURIComponent(await getBranch())}?recursive=1`)).tree;
}

const toB64 = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const textToB64 = t => toB64(new TextEncoder().encode(t));
const b64ToText = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, "")), c => c.charCodeAt(0)));

async function readRaw(path, ref){
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : refQ();
  const d = await gh(`/contents/${encPath(path)}${q}`);
  if (d.content || !d.size) return (d.content || "").replace(/\n/g, "");
  // 超過 1MB 的檔案，contents API 不會回傳內容，要改用 blob API 讀（最大 100MB）
  return (await gh(`/git/blobs/${d.sha}`)).content.replace(/\n/g, "");
}
const readFile = async (path, ref) => b64ToText(await readRaw(path, ref));
async function getSha(path){
  try { return (await gh(`/contents/${encPath(path)}${refQ()}`)).sha; } catch(e){ return null; }
}
async function commitsOf(path, n){
  const b = branch() ? `&sha=${encodeURIComponent(branch())}` : "";
  return gh(`/commits?path=${encodeURIComponent(path)}&per_page=${n}${b}`);
}

/* ---------- 入口設定 portal.json ---------- */
async function loadConfig(){
  let c = null;
  if (detectRepo()){ try { c = JSON.parse(await readFile(CONFIG.configFile)); } catch(e){} }
  if (!c){ try { c = await (await fetch(CONFIG.configFile, {cache: "no-store"})).json(); } catch(e){} }
  CFG = {...DEFAULT_CFG, ...(c || {})};
  ["pinned", "hidden"].forEach(k => { CFG[k] = Array.isArray(CFG[k]) ? [...CFG[k]] : []; });
  if (!/^#[0-9a-f]{6}$/i.test(CFG.accent)) CFG.accent = DEFAULT_CFG.accent;
  if (typeof CFG.title !== "string" || !CFG.title.trim()) CFG.title = DEFAULT_CFG.title;
  applyLook();
}
function applyLook(){
  document.documentElement.style.setProperty("--accent", CFG.accent);
  document.title = CFG.title; $("siteTitle").textContent = CFG.title;
}

/* ---------- 讀取網頁和資料夾 ---------- */
function mkItem(rel, sha){
  return {rel, sha, file: baseName(rel), dir: parentOf(rel), path: relPath(rel)};
}
function addAncestors(set, dir){
  while (dir){ set.add(dir); dir = parentOf(dir); }
}
async function listFromGitHub(){
  const tree = await getTree(), pre = CONFIG.folder + "/";
  const files = [], folders = new Set();
  tree.forEach(n => {
    if (!n.path.startsWith(pre)) return;
    const rel = n.path.slice(pre.length);
    if (n.type === "tree") folders.add(rel);
    else if (n.type === "blob" && /\.html?$/i.test(rel)) files.push(mkItem(rel, n.sha));
  });
  const r = detectRepo();
  return {source: `GitHub · ${r.owner}/${r.repo}`, files, folders};
}
async function listFromManifest(){
  const res = await fetch("pages.json", {cache: "no-store"});
  if (!res.ok) throw new Error("no manifest");
  const data = await res.json(), folders = new Set();
  const files = data.map(x => typeof x === "string" ? x : x.file).filter(Boolean).map(rel => mkItem(rel));
  files.forEach(f => addAncestors(folders, f.dir));
  return {source: "pages.json", files, folders};
}

// 讀每個網頁的標題、描述、分類、縮圖和更新時間（用檔案 sha 快取，沒改過就不重讀）
async function enrich(item){
  if (item.sha){
    const dKey = `date:${item.path}@${item.sha}`;
    item.updated = LS.getJSON(dKey);
    if (!item.updated){
      try {
        const c = (await commitsOf(item.path, 1))[0];
        item.updated = Date.parse(c.commit.committer.date);
        LS.setJSON(dKey, item.updated);
      } catch(e){}
    }
  }
  const mKey = item.sha && `meta:${item.path}@${item.sha}`;
  let info = mKey && LS.getJSON(mKey);
  if (!info){
    try{
      const viaApi = item.sha && LS.get("token");
      const html = viaApi ? await readFile(item.path)
                          : await (await fetch(encPath(item.path), {cache: "no-store"})).text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const meta = sel => doc.querySelector(sel)?.getAttribute("content") || "";
      info = {
        title: doc.querySelector("title")?.textContent.trim() || "",
        descMeta: meta('meta[name="description"]'),
        firstP: doc.querySelector("p")?.textContent.trim().slice(0, 80) || "",
        category: meta('meta[name="category"]'),
        imageRaw: meta('meta[property="og:image"]') || meta('meta[name="thumbnail"]')
      };
      const fresh = item.updated && Date.now() - item.updated < 10 * 60 * 1000;
      if (mKey && (viaApi || !fresh)) LS.setJSON(mKey, info);
    }catch(e){ info = {}; }
  }
  item.title = info.title || item.file.replace(/\.html?$/i, "").replace(/[-_]/g, " ");
  item.descMeta = info.descMeta || "";
  item.description = info.descMeta || info.firstP || "";
  item.category = info.category || "未分類";
  item.imageRaw = info.imageRaw || "";
  item.image = item.imageRaw ? new URL(item.imageRaw, new URL(encPath(item.path), location.href)).href : "";
  return item;
}

let ALL = [], FOLDERS = new Set(), PROJECTS = new Set(), cwd = "", activeCat = "全部", loadSeq = 0;
// 多選：key 是 "f:網頁路徑" 或 "d:資料夾路徑"；RENDERED 是目前畫面上的卡片（給「全選」用）
let selecting = false, RENDERED = [];
const SEL = new Set();

// keepConfig：剛存好設定時不要重讀 portal.json，避免把排隊中動作改到一半的設定蓋掉
async function load(opts = {}){
  const my = ++loadSeq;
  if (!opts.keepConfig) await loadConfig();
  let result = {source: "—", files: [], folders: new Set()};
  try { result = await listFromGitHub(); }
  catch(e){ try { result = await listFromManifest(); } catch(e2){} }
  const files = await Promise.all(result.files.map(enrich));
  if (my !== loadSeq) return;           // 有更新的 load 在跑，這次的結果丟掉
  const projects = new Set();
  files.forEach(f => {
    f.project = f.dir && /^index\.html?$/i.test(f.file) ? f.dir : "";
    if (f.project) projects.add(f.project);
  });
  ALL = files; FOLDERS = result.folders; PROJECTS = projects;
  readHash();
  if (cwd && !FOLDERS.has(cwd)) cwd = "";
  // 手機上只留 repo 名稱（.m-hide 的部分會藏起來），不然整行太長會被切成「資…」
  const src = escText(result.source).replace(/^GitHub · /, '<span class="m-hide">GitHub · </span>');
  $("meta").innerHTML = `<span class="m-hide">來源 </span><b>${src}</b><span class="m-hide"> · 資料夾 <b>/${CONFIG.folder}</b></span>`;
  applyFilter();
}

/* ---------- 資料夾導覽（網址 #/資料夾/子資料夾，可以直接分享）---------- */
function readHash(){
  const h = location.hash.replace(/^#\/?/, "");
  cwd = h.split("/").filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch(e){ return s; } }).join("/");
}
function openFolder(d){
  $("q").value = "";
  const h = "#/" + encPath(d);
  if (location.hash === h || (!d && !location.hash)){ cwd = d; applyFilter(); }
  else location.hash = h;
}
addEventListener("hashchange", () => { readHash(); closeMenu(); activeCat = "全部"; SEL.clear(); applyFilter(); scrollTo({top: 0}); });

const visibleFiles = () => ALL.filter(it => !CFG.hidden.includes(it.rel) || canManage());
const inFolder = (rel, d) => !d || rel === d || rel.startsWith(d + "/");
const subFolders = d => [...FOLDERS].filter(f => parentOf(f) === d && !PROJECTS.has(f)).sort(cmp);

function sortList(list){
  const mode = LS.get("sort") || "updated";
  return list.sort((a, b) => {
    const pa = CFG.pinned.includes(a.rel), pb = CFG.pinned.includes(b.rel);
    if (pa !== pb) return pa ? -1 : 1;
    if (mode === "updated" && (a.updated || b.updated) && a.updated !== b.updated)
      return (b.updated || 0) - (a.updated || 0);
    if (mode === "file") return cmp(a.rel, b.rel);
    return cmp(a.title, b.title);
  });
}

function applyFilter(){
  const k = $("q").value.trim().toLowerCase(), searching = !!k;
  const scope = visibleFiles().filter(it =>
    searching || it.dir === cwd || (it.project && parentOf(it.project) === cwd));
  renderChips(scope);
  const files = scope.filter(it =>
    (activeCat === "全部" || it.category === activeCat) &&
    (!searching || (it.title + it.rel + it.description + it.category).toLowerCase().includes(k)));
  const folders = searching || activeCat !== "全部" ? [] : subFolders(cwd);
  render(folders, sortList(files), searching);
}

function renderChips(scope){
  const counts = {};
  scope.forEach(it => counts[it.category] = (counts[it.category] || 0) + 1);
  const cats = ["全部", ...Object.keys(counts).sort(cmp)];
  if (!counts[activeCat]) activeCat = "全部";
  $("chips").style.display = cats.length <= 2 ? "none" : "flex";
  $("chips").innerHTML = "";
  cats.forEach(c => {
    const b = document.createElement("button");
    b.className = "chip" + (c === activeCat ? " on" : "");
    b.innerHTML = `<span></span><small>${c === "全部" ? scope.length : counts[c]}</small>`;
    b.querySelector("span").textContent = c;
    b.onclick = () => { activeCat = c; applyFilter(); };
    $("chips").appendChild(b);
  });
}

function renderCrumbs(searching){
  const nav = $("crumbs"); nav.innerHTML = "";
  const parts = cwd ? cwd.split("/") : [];
  // 在最上層、沒有在搜尋時做記號：手機上這時路徑列只有「🏠 全部」，會藏起來
  nav.closest(".crumbbar").classList.toggle("at-root", !parts.length && !searching);
  const mk = (label, dir, cur) => {
    const b = document.createElement("button");
    b.textContent = label; b.title = label;
    if (cur) b.className = "cur";
    b.onclick = () => openFolder(dir);
    makeDropTarget(b, dir);
    nav.appendChild(b);
  };
  if (searching){
    mk("🏠 全部", "", false);
    const s = document.createElement("span"); s.className = "note"; s.textContent = "🔍 搜尋全部資料夾";
    nav.appendChild(s); return;
  }
  mk("🏠 全部", "", !parts.length);
  parts.forEach((p, i) => {
    const s = document.createElement("span"); s.className = "sep"; s.textContent = "/";
    nav.appendChild(s);
    mk(p, parts.slice(0, i + 1).join("/"), i === parts.length - 1);
  });
  nav.scrollLeft = nav.scrollWidth;   // 手機上路徑太長時，捲到最右邊顯示目前的資料夾
}

function render(folders, files, searching){
  const view = LS.get("view") || "grid";
  $("grid").classList.toggle("list", view === "list");
  document.querySelectorAll(".seg button").forEach(b => b.classList.toggle("on", b.dataset.view === view));
  renderCrumbs(searching);
  $("count").textContent = searching ? `${files.length} 個結果`
    : [folders.length && `${folders.length} 個資料夾`, `${files.length} 個網頁`].filter(Boolean).join(" · ");
  const grid = $("grid"); grid.innerHTML = "";
  if (thumbIO) thumbIO.disconnect();   // 舊卡片已經拿掉了，不用再追蹤
  RENDERED = [...folders.map(d => "d:" + d), ...files.map(f => "f:" + f.rel)];
  if (selecting) updateSelbar();
  if (!folders.length && !files.length){
    const msg = searching ? "找不到符合的網頁。"
      : !ALL.length && !FOLDERS.size
        ? `還沒有找到網頁。<br>請把 HTML 放進 <code>${CONFIG.folder}/</code> 資料夾，或打開「管理」直接上傳。<br>若不是放在 GitHub Pages，請在 <code>pages.json</code> 列出檔名。`
        : `這個資料夾是空的。${!isAdmin() ? "" : isMobile() ? "<br>按右下角的 ＋ 就能新增或上傳。" : "<br>把檔案拖進視窗，就會上傳到這裡。"}`;
    grid.innerHTML = `<div class="empty">${msg}</div>`;
    return;
  }
  let i = 0;
  // 資料夾自成一區，卡片比網頁小，不會跟網頁擠在同一排被拉高
  if (folders.length){
    const fg = document.createElement("div"); fg.className = "fgrid";
    folders.forEach(d => fg.appendChild(folderCard(d, i++, view)));
    grid.appendChild(fg);
  }
  files.forEach(it => grid.appendChild(fileCard(it, i++, view, searching)));
}

function folderCard(d, i, view){
  const c = document.createElement("div");
  c.className = "card folder"; c.tabIndex = 0; c.setAttribute("role", "button"); c.dataset.key = "d:" + d;
  c.style.animationDelay = `${Math.min(i, 20) * 35}ms`;
  const n = visibleFiles().filter(f => inFolder(f.dir, d)).length, sub = subFolders(d).length;
  c.innerHTML = `${view === "grid" ? '<div class="thumb fthumb">📁</div>' : ""}
    <div class="body">
      <div class="badges"><span class="badge soft">📁 資料夾</span></div>
      <h2></h2><p></p>
      <div class="tools"><button class="ib more" data-act="more" aria-label="更多動作" aria-haspopup="menu">⋯</button></div>
    </div>`;
  c.querySelector("h2").textContent = baseName(d);
  c.querySelector("p").textContent = `${n} 個網頁${sub ? ` · ${sub} 個子資料夾` : ""}`;
  c.onclick = e => {
    if (selecting) return toggleSel("d:" + d, c);
    const btn = e.target.closest("[data-act]");
    if (btn) return showMenu(d, btn, folderMenuItems(d), "📁 " + baseName(d));
    if (!e.target.closest(".tools")) openFolder(d);
  };
  c.onkeydown = e => { if (e.key === "Enter" && e.target === c) selecting ? toggleSel("d:" + d, c) : openFolder(d); };
  if (SEL.has("d:" + d)) c.classList.add("selected");
  addLongPress(c, "d:" + d);
  makeDropTarget(c, d);
  return c;
}

function fileCard(it, i, view, searching){
  const pinned = CFG.pinned.includes(it.rel), hidden = CFG.hidden.includes(it.rel), proj = asProj(it);
  const c = document.createElement("div");
  c.className = "card" + (pinned ? " pinned" : "") + (hidden ? " is-hidden" : "");
  c.tabIndex = 0; c.setAttribute("role", "button"); c.dataset.key = "f:" + it.rel;
  c.style.animationDelay = `${Math.min(i, 20) * 35}ms`;
  c.innerHTML = `
    ${view === "grid" ? '<div class="thumb"></div>' : ""}
    <div class="body">
      <div class="badges"><span class="badge cat"></span>
        ${proj ? '<span class="badge soft">📦 多檔案</span>' : ""}
        ${pinned ? '<span class="badge soft">📌 置頂</span>' : ""}
        ${hidden ? '<span class="badge ghost">🙈 隱藏中</span>' : ""}</div>
      <h2></h2><p></p>
      <div class="file"><span class="fname"></span><span>${it.updated ? ago(it.updated) : ""}</span></div>
      <div class="tools">
        <button class="ib" data-act="copy">🔗 複製連結</button>
        <button class="ib admin-only" data-act="info">✎ 編輯資訊</button>
        <button class="ib more" data-act="more" aria-label="更多動作" aria-haspopup="menu">⋯</button>
      </div>
    </div>`;
  c.querySelector(".cat").textContent = it.category;
  c.querySelector("h2").textContent = it.title;
  c.querySelector("p").textContent = it.description;
  c.querySelector(".fname").textContent = proj ? "📦 " + baseName(it.project) + "/" : searching ? it.rel : it.file;
  const thumb = c.querySelector(".thumb");
  if (thumb){
    if (it.image){
      const img = document.createElement("img");
      img.src = it.image; img.alt = ""; img.loading = "lazy"; img.draggable = false;
      thumb.appendChild(img);
    } else if (saveData){
      const ph = document.createElement("div"); ph.className = "ph";
      ph.textContent = [...it.title][0] || "?";
      thumb.appendChild(ph);
    } else {
      const f = document.createElement("iframe");
      f.loading = "lazy"; f.tabIndex = -1; f.setAttribute("aria-hidden", "true");
      f.dataset.src = encPath(it.path);
      if (thumbIO) thumbIO.observe(f); else f.src = f.dataset.src;
      thumb.appendChild(f);
    }
  }
  c.onclick = e => {
    if (selecting) return toggleSel("f:" + it.rel, c);
    const btn = e.target.closest("[data-act]");
    if (!btn) return e.target.closest(".tools") ? undefined : openViewer(it);
    if (btn.dataset.act === "more") return showMenu(it, btn, fileMenuItems(it), it.title);
    if (btn.dataset.act === "copy") return copyText(pageUrl(it));
    if (btn.dataset.act === "info") return openInfo(it);
  };
  c.onkeydown = e => { if (e.key === "Enter" && e.target === c) selecting ? toggleSel("f:" + it.rel, c) : openViewer(it); };
  if (SEL.has("f:" + it.rel)) c.classList.add("selected");
  addLongPress(c, "f:" + it.rel);
  makeDraggable(c, it);
  return c;
}

/* ---------- 「⋯」選單 ---------- */
function fileMenuItems(it){
  const pinned = CFG.pinned.includes(it.rel), hidden = CFG.hidden.includes(it.rel), proj = asProj(it);
  const items = [
    ["▦", "QR Code", () => openQR(it.title, pageUrl(it))],
    ["↗", "在新分頁開啟", () => window.open(pageUrl(it), "_blank", "noopener")]];
  if (isAdmin()){
    items.push("-",
      ["📌", pinned ? "取消置頂" : "置頂", () => toggleList("pinned", it)],
      ["</>", proj ? "編輯 index.html" : "編輯程式碼", () => openEditor(it)]);
    // 多檔案網頁：移動、改名、刪除都是對整個資料夾
    if (proj) items.push(
      ["🗂", "瀏覽裡面的檔案", () => openFolder(it.project)],
      ["✎", "重新命名資料夾", () => renameFolder(it.project)]);
    items.push(
      ["📂", "移動到…", () => proj ? moveFolderTo(it.project) : moveFileTo(it)],
      ["⬇", proj ? "下載（整個資料夾 .zip）" : "下載", () => proj ? downloadFolder(it.project) : downloadFile(it)],
      [hidden ? "👁" : "🙈", hidden ? "重新顯示" : "隱藏", () => toggleList("hidden", it)],
      "-", ["🗑", proj ? "刪除（整個資料夾）" : "刪除", () => proj ? deleteFolder(it.project) : removePage(it), "danger"]);
  }
  return items;
}
function folderMenuItems(d){
  const items = [
    ["🔗", "複製資料夾連結", () => copyText(folderUrl(d))],
    ["▦", "QR Code", () => openQR(baseName(d), folderUrl(d))]];
  if (isAdmin()) items.push("-",
    ["✎", "重新命名", () => renameFolder(d)],
    ["📂", "移動到…", () => moveFolderTo(d)],
    ["⬇", "下載（.zip）", () => downloadFolder(d)],
    "-", ["🗑", "刪除資料夾", () => deleteFolder(d), "danger"]);
  return items;
}
let menuFor = null;
function showMenu(key, btn, items, title){
  if (menuFor === key && $("menu").classList.contains("open")) return closeMenu();
  menuFor = key;
  const m = $("menu"); m.innerHTML = "";
  const t = document.createElement("div"); t.className = "mt"; t.textContent = title || "";
  m.appendChild(t);   // 標題只在手機的下方選單顯示
  items.forEach(x => {
    if (x === "-") return m.appendChild(document.createElement("hr"));
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    if (x[3]) b.className = x[3];
    b.innerHTML = `<span class="mi"></span><span></span>`;
    b.firstChild.textContent = x[0]; b.lastChild.textContent = x[1];
    b.onclick = () => { closeMenu(); x[2](); };
    m.appendChild(b);
  });
  m.classList.add("open"); $("menuBack").classList.add("on");
  const r = btn.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
  const top = r.bottom + 6 + h > innerHeight - 8 ? r.top - h - 6 : r.bottom + 6;
  m.style.left = left + "px"; m.style.top = Math.max(8, top) + "px";
  if (!isMobile()) m.querySelector("button")?.focus();
}
function closeMenu(){ $("menu").classList.remove("open"); $("menuBack").classList.remove("on"); menuFor = null; }
$("menuBack").onclick = closeMenu;
document.addEventListener("click", e => {
  if (!e.target.closest("#menu") && !e.target.closest('[data-act="more"]')) closeMenu();
});
// 手機捲動時網址列會縮放、觸發 resize，所以只有電腦版才在捲動時關選單
addEventListener("scroll", () => { if (!isMobile()) closeMenu(); }, true);
addEventListener("resize", () => { if (!isMobile()) closeMenu(); });

/* ---------- 複製連結 / QR Code ---------- */
async function copyText(t){
  try { await navigator.clipboard.writeText(t); }
  catch(e){
    const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta);
    ta.select(); document.execCommand("copy"); ta.remove();
  }
  toast("✓ 已複製連結");
}
function openQR(title, url){
  openModal(title, `<div class="qr">
    <img alt="QR Code" src="https://api.qrserver.com/v1/create-qr-code/?size=480x480&margin=12&data=${encodeURIComponent(url)}">
    <div class="url"></div>
    <button class="btn primary" id="qrCopy">🔗 複製連結</button></div>`);
  $("mBody").querySelector(".url").textContent = url;
  $("qrCopy").onclick = () => copyText(url);
}

/* ---------- 預覽 ---------- */
let viewing = null;
function openViewer(it){
  viewing = it;
  $("vTitle").textContent = it.title;
  $("vOpen").href = encPath(it.path);
  $("vFrame").src = encPath(it.path);
  $("viewer").classList.add("open");
  document.body.classList.add("noscroll");
  pushOverlay();
}
$("vCopy").onclick = () => viewing && copyText(pageUrl(viewing));
$("vClose").onclick = () => closeAll();

/* 打開預覽、編輯器、對話框（手機）時記一筆瀏覽紀錄：按手機的「返回」會關掉最上面那一層，而不是離開入口 */
let eOriginal = "", overlayPushed = false;
const anyOverlay = () => ["modal", "viewer", "editorView"].some(id => $(id).classList.contains("open"));
function pushOverlay(){ if (!overlayPushed){ history.pushState({overlay: 1}, ""); overlayPushed = true; } }
// 全部都關掉了，就把剛剛多記的那筆紀錄退回去
function releaseOverlay(){ if (overlayPushed && !anyOverlay()){ overlayPushed = false; history.back(); } }
function closeAll(fromPop){
  const ed = $("editorView").classList.contains("open");
  if (ed && $("eText").value !== eOriginal && !confirm("還沒儲存的修改會不見，確定要關閉嗎？")) return false;
  $("viewer").classList.remove("open"); $("vFrame").src = "about:blank";
  $("editorView").classList.remove("open");
  document.body.classList.remove("noscroll");
  if (!fromPop) releaseOverlay();
  return true;
}
addEventListener("popstate", () => {
  closeMenu();
  if (!overlayPushed) return;
  overlayPushed = false;
  if ($("modal").classList.contains("open")) closeModal(true);
  else if (!closeAll(true)){ pushOverlay(); return; }   // 有沒存的修改、選擇不關閉時，留在編輯器
  if (anyOverlay()) pushOverlay();                      // 下面還有一層（例如編輯器上的版本紀錄），下次返回再關
});

/* ---------- 小對話框 ---------- */
let modalResolve = null;
function openModal(title, html){
  $("mTitle").textContent = title; $("mBody").innerHTML = html; $("modal").classList.add("open");
  if (isMobile()) pushOverlay();
}
function closeModal(fromPop){
  $("modal").classList.remove("open"); $("mBody").innerHTML = "";
  const r = modalResolve; modalResolve = null; if (r) r(null);
  if (!fromPop) releaseOverlay();
}
$("mClose").onclick = () => closeModal();
$("modal").onclick = e => { if (e.target === $("modal")) closeModal(); };
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if ($("menu").classList.contains("open")) return closeMenu();
  if ($("modal").classList.contains("open")) return closeModal();
  const overlayOpen = $("viewer").classList.contains("open") || $("editorView").classList.contains("open");
  if (selecting && !overlayOpen) return setSelecting(false);
  closeAll();
});

/* ---------- 手機鍵盤：算出鍵盤高度，讓對話框停在鍵盤上方 ---------- */
if (window.visualViewport){
  const vv = visualViewport, root = document.documentElement;
  const upd = () => {
    const kb = Math.max(0, Math.round(root.clientHeight - vv.height - vv.offsetTop));
    root.style.setProperty("--kb", (kb > 60 ? kb : 0) + "px");   // 小於 60px 是網址列縮放，不算鍵盤
    root.style.setProperty("--vvh", vv.height + "px");
  };
  vv.addEventListener("resize", upd); vv.addEventListener("scroll", upd); upd();
}
// 點進對話框裡的輸入框時，捲到看得到的位置（資訊表單比較長）
$("modal").addEventListener("focusin", e => {
  if (isMobile() && e.target.matches("input,textarea,select"))
    setTimeout(() => e.target.scrollIntoView({block: "center", behavior: "smooth"}), 300);
});

/* ---------- 工具列 ---------- */
$("sort").value = LS.get("sort") || "updated";
$("sort").onchange = e => { LS.set("sort", e.target.value); applyFilter(); };
document.querySelectorAll(".seg button").forEach(b => b.onclick = () => { LS.set("view", b.dataset.view); applyFilter(); });
$("q").addEventListener("input", applyFilter);
