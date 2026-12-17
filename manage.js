/* =========================================================
   網頁入口：管理功能（需要 GitHub Token）
   所有會動到多個檔案的動作（上傳、移動、刪除、批量）都打包成「一次 commit」：
   全部成功或全部沒做，不會留下做到一半的狀態。
   ========================================================= */

/* ---------- 單一檔案寫入（只用在 portal.json、.nojekyll）---------- */
let writeChain = Promise.resolve();
function serial(fn){ const p = writeChain.then(fn); writeChain = p.catch(() => {}); return p; }
function putFile(path, b64, message){
  return serial(async () => {
    const sha = await getSha(path);
    const body = {message, content: b64};
    if (sha) body.sha = sha;
    if (branch()) body.branch = branch();
    return gh(`/contents/${encPath(path)}`, {method: "PUT", body: JSON.stringify(body)});
  });
}
const saveConfig = () => putFile(CONFIG.configFile, textToB64(JSON.stringify(CFG, null, 2) + "\n"), "更新入口設定");
async function ensureNoJekyll(){
  if (!(await getSha(".nojekyll"))) await putFile(".nojekyll", "", "加入 .nojekyll");
}

/* ---------- 小工具 ---------- */
// 同時最多跑 n 個，回傳結果陣列（順序跟輸入一樣）
async function mapPool(items, n, fn){
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({length: Math.min(n, items.length)}, async () => {
    while (i < items.length){ const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}
const readBlobText = async sha => b64ToText((await gh(`/git/blobs/${sha}`)).content);
const treeMap = tree => new Map(tree.filter(n => n.type === "blob").map(n => [n.path, n]));
const blobsUnder = (tree, dirPath) => tree.filter(n => n.type === "blob" && n.path.startsWith(dirPath + "/"));
const isHtml = p => /\.html?$/i.test(p);

// 置頂 / 隱藏清單裡的路徑跟著改名或刪除；改了就標記，跟著下一次 commit 一起存
let cfgDirty = false;
function renameKeys(fn){
  ["pinned", "hidden"].forEach(k => {
    const next = CFG[k].map(fn).filter(Boolean);
    if (JSON.stringify(next) !== JSON.stringify(CFG[k])){ CFG[k] = next; cfgDirty = true; }
  });
}
// 檔案換到不同深度時，修正指向 pages/ 外面的相對路徑（例如 ../index.html）
function adjustLinks(html, oldDepth, newDepth){
  if (oldDepth === newDepth) return html;
  return html.replace(/((?:href|src|content|action)\s*=\s*["'])((?:\.\.\/)+)/gi, (m, pre, ups) => {
    const n = ups.length / 3;
    return n < oldDepth ? m : pre + "../".repeat(n + newDepth - oldDepth);
  });
}
const validName = n => !!n && !/[\\/:*?"<>|#%]/.test(n) && !n.startsWith(".");
const BAD_NAME = "名稱不能空白、不能用 . 開頭，也不能有 \\ / : * ? \" < > | # % 這些符號";

function needToken(){
  if (!LS.get("token")){ toast("請先在管理面板輸入 GitHub Token"); return true; }
  return false;
}

/* ---------- 一次 commit 送出很多檔案 ----------
   changes 裡每一筆是下面其中一種：
     {path, content}   文字內容
     {path, b64}       二進位內容（圖片、字型…），會先另外上傳
     {path, sha}       沿用 repo 裡已經有的內容（搬檔案時不用重新下載）
     {path, delete:true}                                                   */
async function commitChanges(changes, message, progress = () => {}){
  return serial(async () => {
    const br = await getBranch();
    // 二進位檔先上傳（同時 4 個）；重試時可以直接沿用
    const need = changes.filter(c => c.b64 != null && !c.sha);
    let done = 0;
    await mapPool(need, 4, async c => {
      c.sha = (await gh("/git/blobs", {method: "POST", body: JSON.stringify({content: c.b64, encoding: "base64"})})).sha;
      progress(++done, need.length);
    });
    for (let attempt = 0; ; attempt++){
      const head = (await gh(`/git/ref/heads/${encPath(br)}`)).object.sha;
      const baseTree = (await gh(`/git/commits/${head}`)).tree.sha;
      const exists = treeMap((await gh(`/git/trees/${baseTree}?recursive=1`)).tree);
      const final = new Set(exists.keys()), entries = [];
      for (const c of changes){
        if (c.delete){
          if (exists.has(c.path)) entries.push({path: c.path, mode: exists.get(c.path).mode, type: "blob", sha: null});
          final.delete(c.path); continue;
        }
        const mode = exists.get(c.path)?.mode || "100644";
        entries.push(c.content != null ? {path: c.path, mode, type: "blob", content: c.content}
                                       : {path: c.path, mode, type: "blob", sha: c.sha});
        final.add(c.path);
      }
      // 置頂 / 隱藏有變動，就把 portal.json 一起放進同一個 commit
      const withCfg = cfgDirty;
      if (withCfg) entries.push({path: CONFIG.configFile, mode: "100644", type: "blob", content: JSON.stringify(CFG, null, 2) + "\n"});
      // pages.json（備用清單）也一起更新
      const pre = CONFIG.folder + "/";
      if (changes.some(c => c.path.startsWith(pre) && isHtml(c.path))){
        const list = [...final].filter(p => p.startsWith(pre) && isHtml(p)).map(p => p.slice(pre.length)).sort();
        let old = null;
        const pj = exists.get("pages.json");
        if (pj){ try { old = JSON.parse(await readBlobText(pj.sha)).map(x => typeof x === "string" ? x : x.file).sort(); } catch(e){} }
        if (JSON.stringify(old) !== JSON.stringify(list))
          entries.push({path: "pages.json", mode: "100644", type: "blob", content: JSON.stringify(list, null, 2) + "\n"});
      }
      if (!entries.length) return null;
      progress(need.length, need.length, true);
      const tree = await gh("/git/trees", {method: "POST", body: JSON.stringify({base_tree: baseTree, tree: entries})});
      const commit = await gh("/git/commits", {method: "POST", body: JSON.stringify({message, tree: tree.sha, parents: [head]})});
      try{
        await gh(`/git/refs/heads/${encPath(br)}`, {method: "PATCH", body: JSON.stringify({sha: commit.sha})});
        if (withCfg) cfgDirty = false;
        return commit;
      }catch(e){
        // 同一時間 repo 有別的修改（例如你在 GitHub 網站上改了東西），用最新的版本重來一次
        if (attempt < 2 && /^(409|422)/.test(e.message)) continue;
        throw e;
      }
    }
  });
}

/* ---------- 工作排隊 + 進度面板 ----------
   run() 把動作排進佇列，一次做一個。fn(report) 回傳 {changes, message, ok}，回傳 null 代表不用做。
   某個動作失敗時，後面排隊的會先暫停，等你決定要繼續還是取消。                         */
const TASKS = [];
let taskSeq = 0, queueRunning = false, queuePaused = false, clearTimer = null;
// 手機上進度面板平常只顯示一行，點一下才展開；電腦上直接展開
function showTasksPanel(){
  const box = $("tasks");
  if (!isMobile()) box.classList.remove("min");
  else if (!box.classList.contains("on")) box.classList.add("min");
}
function run(label, fn, desc = label){
  if (needToken()) return Promise.resolve(false);
  return new Promise(resolve => {
    TASKS.push({id: ++taskSeq, label, desc, fn, resolve, status: "waiting", detail: "排隊中", pct: 0});
    showTasksPanel();
    renderTasks(); pump();
  });
}
async function pump(){
  if (queueRunning || queuePaused) return;
  const t = TASKS.find(x => x.status === "waiting");
  if (!t) return;
  queueRunning = true;
  const set = (detail, pct) => { t.detail = detail; if (pct != null) t.pct = pct; renderTasks(); };
  t.status = "running"; set("準備中…", 5);
  let ok = false;
  // 先記下置頂 / 隱藏清單；這個動作失敗時馬上還原，不會讓失敗動作的改名影響到下一個動作
  const keysBefore = {pinned: [...CFG.pinned], hidden: [...CFG.hidden]};
  try{
    const res = await t.fn(msg => set(msg));
    if (!res){ t.status = "canceled"; t.detail = "沒有需要改的東西"; }
    else {
      const writes = res.changes.filter(c => !c.delete).map(c => c.path);
      const dup = writes.find((p, i) => writes.indexOf(p) !== i);
      if (dup) throw new Error(`有兩個項目會變成同一個路徑：${dup.slice(CONFIG.folder.length + 1)}`);
      set("整理要改的檔案…", 15);
      await commitChanges(res.changes, res.message, (i, n, sending) =>
        sending ? set("送出到 GitHub…", 92) : set(`上傳檔案 ${i}/${n}`, 15 + Math.round(i / n * 75)));
      t.status = "done"; t.detail = res.ok; t.pct = 100; ok = true;
    }
  }catch(e){
    t.status = "failed"; t.detail = e.message;
    CFG.pinned = keysBefore.pinned; CFG.hidden = keysBefore.hidden;
    $("tasks").classList.remove("min");   // 有失敗就展開，讓你看到原因
    if (TASKS.some(x => x.status === "waiting")) queuePaused = true;
    toast(`✗ ${t.label}失敗：${e.message}`);
  }
  cfgDirty = false; queueRunning = false;
  t.resolve(ok);
  // 只重讀檔案清單，不重讀 portal.json：成功時記憶體裡的設定就是最新的，失敗時上面已經還原了。
  // （如果在重讀途中你按了「繼續」，重讀回來的設定可能會蓋掉下一個動作剛改的置頂，所以不重讀）
  load({keepConfig: true});
  renderTasks(); pump();
}
const taskIcon = s => ({waiting: "⏳", running: '<span class="spin">⟳</span>', done: "✓", failed: "✗", canceled: "–"})[s];
function renderTasks(){
  const box = $("tasks"), list = TASKS.filter(t => !t.cleared);
  // 記住清單捲到哪裡：你往上捲著看的時候，不要每次更新進度就被拉回最下面
  const oldUl = box.querySelector(".tlist");
  const keepScroll = oldUl && oldUl.scrollTop + oldUl.clientHeight < oldUl.scrollHeight - 8 ? oldUl.scrollTop : null;
  clearTimeout(clearTimer);
  if (!list.length){ box.classList.remove("on"); return; }
  box.classList.add("on");
  const n = s => list.filter(t => t.status === s).length;
  const active = n("running") + n("waiting"), failed = n("failed");
  const min = box.classList.contains("min"), cur = list.find(t => t.status === "running");
  const head = queuePaused ? `⏸ 已暫停：有動作失敗，還有 ${n("waiting")} 個在等`
    // 收合時只剩這一行，所以直接寫出正在做什麼
    : active && min && cur ? `${cur.desc}：${cur.detail}${n("waiting") ? `（還有 ${n("waiting")} 個）` : ""}`
    : active ? `進行中 · ${n("waiting") ? `還有 ${n("waiting")} 個排隊` : "最後一個"}`
    : failed ? `完成，但有 ${failed} 個失敗` : "✓ 全部完成，GitHub Pages 約 1 分鐘後更新";
  box.innerHTML = `<div class="thead" id="tHead"><span></span><button class="ib" aria-label="${min ? "展開" : "收合"}">${min ? "▴" : "▾"}</button></div>
    ${min && cur ? `<div class="hbar"><i style="width:${cur.pct}%"></i></div>` : ""}
    <ul class="tlist"></ul><div class="tfoot"></div>`;
  box.querySelector(".thead span").textContent = head;
  const ul = box.querySelector(".tlist");
  list.forEach(t => {
    const li = document.createElement("li");
    li.className = "titem " + t.status;
    li.innerHTML = `<span class="ic">${taskIcon(t.status)}</span><span class="tt"></span>
      ${t.status === "waiting" ? '<button class="ib" aria-label="取消這個動作">✕</button>' : "<span></span>"}
      <small></small>${t.status === "running" ? `<div class="tbar"><i style="width:${t.pct}%"></i></div>` : ""}`;
    li.querySelector(".tt").textContent = t.desc;
    li.querySelector("small").textContent = t.detail;
    const x = li.querySelector("button");
    if (x) x.onclick = () => { t.status = "canceled"; t.detail = "已取消"; t.resolve(false); renderTasks(); };
    ul.appendChild(li);
  });
  const foot = box.querySelector(".tfoot");
  const btn = (label, fn, cls = "") => {
    const b = document.createElement("button"); b.className = "btn " + cls; b.textContent = label; b.onclick = fn; foot.appendChild(b);
  };
  if (queuePaused){
    btn("取消剩下的", () => {
      TASKS.filter(t => t.status === "waiting").forEach(t => { t.status = "canceled"; t.detail = "已取消"; t.resolve(false); });
      queuePaused = false; renderTasks();
    }, "danger");
    btn("繼續", () => { queuePaused = false; renderTasks(); pump(); }, "primary");
  } else if (!active) btn("清除", () => { TASKS.forEach(t => t.cleared = true); renderTasks(); });
  $("tHead").onclick = () => { box.classList.toggle("min"); renderTasks(); };
  ul.scrollTop = keepScroll ?? ul.scrollHeight;
  // 全部順利完成：幾秒後自動收掉
  if (!active && !failed && !queuePaused) clearTimer = setTimeout(() => { TASKS.forEach(t => t.cleared = true); renderTasks(); }, 6000);
}
// 還有動作沒做完就關掉網頁，先提醒
addEventListener("beforeunload", e => {
  if (TASKS.some(t => t.status === "waiting" || t.status === "running")){ e.preventDefault(); e.returnValue = ""; }
});

/* ---------- 規劃各種動作要改哪些檔案 ---------- */
// 搬一個 tree 節點：HTML 換了層數就修正 ../ 路徑，其他直接沿用原本的內容
async function moveEntry(n, newPath){
  const od = n.path.split("/").length - 1, nd = newPath.split("/").length - 1;
  const write = od !== nd && isHtml(n.path)
    ? {path: newPath, content: adjustLinks(await readBlobText(n.sha), od, nd)}
    : {path: newPath, sha: n.sha};
  return [write, {path: n.path, delete: true}];
}
// transform：要順便改內容時傳進來（例如改標題），會在輪到這個動作時才讀最新的檔案來改
async function planMoveFile(tree, it, newRel, transform = null){
  const m = treeMap(tree), newPath = relPath(newRel);
  if (!m.has(it.path)) throw new Error(`找不到 ${it.rel}，可能已經被移動或刪除了`);
  if (newPath !== it.path && m.has(newPath)) throw new Error(`「${newRel}」已經有同名的檔案`);
  renameKeys(k => k === it.rel ? newRel : k);
  if (transform){
    const src = adjustLinks(transform(await readBlobText(m.get(it.path).sha)), depthOf(it.dir), depthOf(parentOf(newRel)));
    return newPath === it.path ? [{path: newPath, content: src}] : [{path: newPath, content: src}, {path: it.path, delete: true}];
  }
  return newPath === it.path ? [] : moveEntry(m.get(it.path), newPath);
}
async function planMoveFolder(tree, d, newRel){
  if (newRel === d) return [];
  if (newRel.startsWith(d + "/")) throw new Error("不能把資料夾移到它自己裡面");
  const oldPre = relPath(d), newPre = relPath(newRel);
  if (tree.some(n => n.path === newPre || n.path.startsWith(newPre + "/"))) throw new Error(`「${newRel}」已經存在`);
  const moved = await mapPool(blobsUnder(tree, oldPre), 4, n => moveEntry(n, newPre + n.path.slice(oldPre.length)));
  renameKeys(k => k.startsWith(d + "/") ? newRel + k.slice(d.length) : k);
  return moved.flat();
}
function planDeleteFolder(tree, d){
  renameKeys(k => k.startsWith(d + "/") ? null : k);
  return blobsUnder(tree, relPath(d)).map(n => ({path: n.path, delete: true}));
}
function planDeleteFile(it){
  renameKeys(k => k === it.rel ? null : k);
  return [{path: it.path, delete: true}];
}

/* ---------- 對話框：輸入文字 / 選資料夾 ---------- */
function ask(title, label, value = ""){
  return new Promise(res => {
    openModal(title, `<div class="form"><label><span></span><input id="askIn"></label>
      <div class="row"><button class="btn primary" id="askOk">確定</button><button class="btn" id="askNo">取消</button></div></div>`);
    $("mBody").querySelector("label span").textContent = label;
    const inp = $("askIn"); inp.value = value; inp.focus(); inp.select();
    modalResolve = res;
    const done = v => { modalResolve = null; closeModal(); res(v); };
    $("askOk").onclick = () => done(inp.value.trim());
    $("askNo").onclick = () => done(null);
    inp.onkeydown = e => { if (e.key === "Enter") done(inp.value.trim()); };
  });
}
function pickFolder(title, exclude){
  return new Promise(res => {
    const opts = ["", ...[...FOLDERS].filter(f => !PROJECTS.has(f)).sort(cmp)]
      .filter(f => !exclude || (f !== exclude && !f.startsWith(exclude + "/")));
    openModal(title, `<div class="form"><label>移到哪個資料夾<select id="pkSel"></select></label>
      <div class="row"><button class="btn primary" id="pkOk">移動</button><button class="btn" id="pkNo">取消</button></div></div>`);
    const sel = $("pkSel");
    opts.forEach(f => {
      const o = document.createElement("option"); o.value = f;
      o.textContent = f ? "　".repeat(f.split("/").length - 1) + "📁 " + baseName(f) : "🏠 最上層";
      sel.appendChild(o);
    });
    if (opts.includes(cwd)) sel.value = cwd;
    modalResolve = res;
    const done = v => { modalResolve = null; closeModal(); res(v); };
    $("pkOk").onclick = () => done(sel.value);
    $("pkNo").onclick = () => done(null);
  });
}

/* ---------- 登入狀態、設定面板、外觀 ---------- */
function refreshAuth(){
  const r = detectRepo();
  $("repoField").hidden = !!r && !LS.get("owner");
  $("fRepoFull").value = LS.get("owner") ? `${LS.get("owner")}/${LS.get("repo")}` : "";
  $("fToken").value = LS.get("token");
  $("fTitle").value = CFG.title; $("fAccent").value = CFG.accent;
  const s = $("authStatus");
  if (!LS.get("token")){ s.className = "status"; s.textContent = "尚未設定 Token"; return; }
  s.className = "status"; s.textContent = "檢查中…";
  gh("").then(d => {
    // 這裡只能確認「你的帳號」有權限；Token 本身的權限要實際存檔才知道
    s.className = "status " + (d.permissions?.push ? "ok" : "bad");
    s.textContent = d.permissions?.push ? `✓ 已連線 ${d.full_name}` : `已連線 ${d.full_name}，但你的帳號沒有寫入權限`;
    if (d.permissions?.push) ensureNoJekyll().catch(() => {});
  }).catch(e => { s.className = "status bad"; s.textContent = "✗ " + e.message; });
}
// 設定面板：已經有 Token 就自動收起來，只留一行狀態
function setPanel(open){
  $("panel").classList.toggle("collapsed", !open);
  $("panelToggle").textContent = open ? "收起 ▴" : "設定 ▾";
}
const panelDefault = () => !LS.get("token") || LS.get("panelOpen") === "1";
$("panelToggle").onclick = () => {
  const open = $("panel").classList.contains("collapsed");
  LS.set("panelOpen", open ? "1" : ""); setPanel(open);
};
setPanel(panelDefault());

$("adminToggle").onclick = () => {
  document.body.classList.toggle("admin");
  if (!isAdmin() && selecting) setSelecting(false);
  setPanel(panelDefault());
  closeMenu(); refreshAuth(); applyFilter();
};
$("saveSettings").onclick = () => {
  if (!$("repoField").hidden){
    const [owner, repo] = $("fRepoFull").value.trim().replace(/^https?:\/\/github\.com\//, "").split("/");
    LS.set("owner", owner); LS.set("repo", repo);
  }
  LS.set("token", $("fToken").value.trim());
  if (LS.get("token")){ LS.set("panelOpen", ""); setPanel(false); }
  toast("Token 已儲存"); refreshAuth(); load();
};
$("logout").onclick = () => { LS.set("token", ""); setPanel(true); refreshAuth(); applyFilter(); toast("已從這台電腦清除 Token"); };
$("fAccent").oninput = e => document.documentElement.style.setProperty("--accent", e.target.value);
$("saveLook").onclick = async () => {
  if (needToken()) return;
  CFG.title = $("fTitle").value.trim() || DEFAULT_CFG.title;
  CFG.accent = $("fAccent").value;
  applyLook();
  try { await saveConfig(); toast("✓ 外觀已儲存，約 1 分鐘後所有人都會看到"); }
  catch(e){ toast("✗ 儲存失敗：" + e.message); }
};

// 置頂 / 隱藏（只改 portal.json）
async function toggleList(key, it){
  if (needToken()) return;
  const arr = CFG[key], i = arr.indexOf(it.rel);
  i >= 0 ? arr.splice(i, 1) : arr.push(it.rel);
  applyFilter();
  try { await saveConfig(); toast(key === "pinned" ? (i >= 0 ? "已取消置頂" : "📌 已置頂") : (i >= 0 ? "👁 已重新顯示" : "🙈 已隱藏，只有管理模式看得到")); }
  catch(e){ i >= 0 ? arr.splice(i, 0, it.rel) : arr.pop(); applyFilter(); toast("✗ 儲存失敗：" + e.message); }
}

/* ---------- 上傳：任何檔案、整個資料夾，一次 commit ---------- */
const SKIP = /^(node_modules|__MACOSX|Thumbs\.db|desktop\.ini)$/i;
const MAX_SIZE = 50 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});
// 小的文字檔直接放進 commit；圖片等二進位檔另外上傳
async function fileChange(path, file){
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 512 * 1024){ try { return {path, content: utf8.decode(bytes)}; } catch(e){} }
  return {path, b64: toB64(bytes)};
}
// items: [{file, rel}]，rel 是相對於上傳位置的路徑（拖資料夾時會有子資料夾）
async function uploadFiles(items, dir = cwd){
  if (needToken()) return;
  const skipped = [], okItems = [];
  for (const x of items){
    const segs = x.rel.split("/");
    if (segs.some(s => SKIP.test(s) || s.startsWith("."))) continue;   // 隱藏檔、node_modules 直接略過
    if (!segs.every(validName)){ skipped.push(`${x.rel}（名稱有特殊符號）`); continue; }
    if (x.file.size > MAX_SIZE){ skipped.push(`${x.rel}（超過 50MB）`); continue; }
    okItems.push(x);
  }
  const skipNote = skipped.length ? `\n有 ${skipped.length} 個會略過：${skipped.slice(0, 3).join("、")}${skipped.length > 3 ? "…" : ""}` : "";
  if (!okItems.length) return toast("沒有可以上傳的檔案" + skipNote.replace("\n", "。"));
  const where = dir || "最上層";
  // 確認放在排隊之前，才不會輪到它的時候突然跳出對話框
  let m;
  try { m = treeMap(await getTree()); } catch(e){ return toast("✗ " + e.message); }
  const paths = okItems.map(x => relPath(join(dir, x.rel)));
  const over = paths.filter(p => m.has(p)).length;
  if ((okItems.length > 1 || over || skipped.length) &&
      !confirm(`要上傳 ${okItems.length} 個檔案到「${where}」嗎？${over ? `\n其中 ${over} 個會覆蓋同名的檔案。` : ""}${skipNote}`)) return;
  run("上傳", async report => {
    report(`讀取 ${okItems.length} 個檔案…`);
    const changes = await mapPool(okItems, 4, (x, i) => fileChange(paths[i], x.file));
    return {changes, message: `上傳 ${okItems.length} 個檔案到 ${relPath(dir)}`, ok: `✓ 已上傳 ${okItems.length} 個檔案`};
  }, okItems.length === 1 ? `上傳「${okItems[0].rel}」到「${where}」` : `上傳 ${okItems.length} 個檔案到「${where}」`);
}
// 拖進來的東西：一定要在 drop 事件當下就取出來，之後才慢慢讀資料夾內容
function dropItems(e){
  const dt = e.dataTransfer;
  const entries = [...(dt.items || [])].filter(i => i.kind === "file")
    .map(i => i.webkitGetAsEntry ? i.webkitGetAsEntry() : null).filter(Boolean);
  const files = [...dt.files];
  return (async () => {
    if (!entries.length) return files.map(f => ({file: f, rel: f.name}));
    const out = [];
    for (const en of entries) await walk(en, "", out);
    return out;
  })();
}
async function walk(entry, prefix, out){
  if (SKIP.test(entry.name) || entry.name.startsWith(".")) return;
  if (entry.isFile){ out.push({file: await new Promise((res, rej) => entry.file(res, rej)), rel: prefix + entry.name}); return; }
  const reader = entry.createReader();
  for (;;){
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));   // 一次最多給 100 個，要一直讀到空
    if (!batch.length) break;
    for (const c of batch) await walk(c, prefix + entry.name + "/", out);
  }
}
function uploadMenu(btn){
  if (needToken()) return;
  const items = [["📄", "上傳檔案", () => $("fileInput").click()]];
  if (!isMobile()) items.push(["📁", "上傳整個資料夾", () => $("dirInput").click()]);
  showMenu("__up__", btn, items, `上傳到「${cwd || "最上層"}」`);
}
$("uploadBtn").onclick = e => uploadMenu(e.currentTarget);
$("fileInput").onchange = e => { uploadFiles([...e.target.files].map(f => ({file: f, rel: f.name}))); e.target.value = ""; };
$("dirInput").onchange = e => { uploadFiles([...e.target.files].map(f => ({file: f, rel: f.webkitRelativePath || f.name}))); e.target.value = ""; };

let dragRel = null;   // 正在拖的網頁卡片
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
let dzCount = 0;
const hideDZ = () => { dzCount = 0; $("dropzone").classList.remove("on"); };
addEventListener("dragenter", e => {
  if (dragRel || !hasFiles(e)) return;
  dzCount++;
  $("dropzone").textContent = isAdmin()
    ? `放開以上傳到「${cwd ? "📁 " + cwd : "🏠 最上層"}」（可以拖整個資料夾），或拖到某個資料夾上`
    : "要上傳檔案，請先打開右上角的「⚙ 管理」";
  $("dropzone").classList.add("on");
});
addEventListener("dragleave", e => { if (hasFiles(e) && --dzCount <= 0) hideDZ(); });
addEventListener("dragover", e => { if (!dragRel && hasFiles(e)) e.preventDefault(); });
addEventListener("drop", e => {
  if (!hasFiles(e) || dragRel) return;
  e.preventDefault(); hideDZ();
  if (!isAdmin()) return toast("要上傳檔案，請先打開右上角的「⚙ 管理」");
  const p = dropItems(e); toast("讀取中…");
  p.then(list => uploadFiles(list)).catch(err => toast("✗ 讀取失敗：" + err.message));
});

/* ---------- 拖卡片到資料夾 = 移動 ---------- */
function makeDraggable(c, it){
  // 觸控螢幕不開拖拉：長按會被拿來多選，兩個會打架
  if (!canManage() || isTouch()) return;
  c.draggable = true;
  c.addEventListener("dragstart", e => {
    if (selecting){ e.preventDefault(); return; }
    dragRel = it.rel; c.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", it.rel);
  });
  c.addEventListener("dragend", () => { dragRel = null; c.classList.remove("dragging"); });
}
function makeDropTarget(el, dir){
  const ok = e => dragRel || (isAdmin() && hasFiles(e));
  el.addEventListener("dragover", e => { if (!ok(e)) return; e.preventDefault(); el.classList.add("drop-ok"); });
  el.addEventListener("dragleave", e => { if (!el.contains(e.relatedTarget)) el.classList.remove("drop-ok"); });
  el.addEventListener("drop", e => {
    if (!ok(e)) return;
    e.preventDefault(); e.stopPropagation(); el.classList.remove("drop-ok");
    if (!dragRel){   // 從電腦拖檔案或資料夾到資料夾上 = 上傳到那個資料夾
      hideDZ();
      const p = dropItems(e); toast("讀取中…");
      return p.then(list => uploadFiles(list, dir)).catch(err => toast("✗ 讀取失敗：" + err.message));
    }
    const it = ALL.find(x => x.rel === dragRel); dragRel = null;
    if (!it) return;
    if (asProj(it)){ if (parentOf(it.project) !== dir) moveFolder(it.project, join(dir, baseName(it.project))); }
    else if (it.dir !== dir) movePage(it, join(dir, it.file));
  });
}

/* ---------- 網頁：移動、刪除 ---------- */
async function movePage(it, newRel, transform = null){
  const moving = relPath(newRel) !== it.path;
  return run(moving ? "移動" : "儲存", async () => ({
    changes: await planMoveFile(await getTree(), it, newRel, transform),
    message: moving ? `移動 ${it.rel} → ${newRel}` : `更新資訊 ${it.rel}`,
    ok: moving ? `✓ 已移到「${parentOf(newRel) || "最上層"}」` : "✓ 已儲存"
  }), moving ? (parentOf(newRel) === it.dir ? `重新命名「${it.file}」→「${baseName(newRel)}」` : `移動「${it.title}」到「${parentOf(newRel) || "最上層"}」`)
             : `儲存「${it.title}」的資訊`);
}
async function moveFileTo(it){
  if (needToken()) return;
  const d = await pickFolder(`移動「${it.title}」`);
  if (d === null || d === it.dir) return;
  movePage(it, join(d, it.file));
}
async function removePage(it){
  if (needToken()) return;
  if (!confirm(`確定要從 GitHub 刪除「${it.title}」(${it.rel}) 嗎？\n之後還是可以從 GitHub 的 commit 紀錄救回來。`)) return;
  run("刪除", async () => ({changes: planDeleteFile(it), message: `刪除 ${it.rel}`, ok: "✓ 已刪除"}), `刪除「${it.title}」`);
}

/* ---------- 資料夾：新增、改名、移動、刪除 ---------- */
// Git 不能存空資料夾，所以新資料夾裡會放一個看不到的 .keep 檔
$("newFolder").onclick = async () => {
  if (needToken()) return;
  const name = await ask("新增資料夾", `建立在「${cwd || "最上層"}」裡，資料夾名稱：`);
  if (name === null) return;
  if (!validName(name)) return toast(BAD_NAME);
  const d = join(cwd, name);
  if (FOLDERS.has(d)) return toast("已經有這個資料夾了");
  const from = cwd;
  if (await run("建立資料夾", async () => ({
    changes: [{path: relPath(d) + "/.keep", content: ""}], message: `新增資料夾 ${d}`, ok: `✓ 已建立資料夾「${name}」`
  }), `建立資料夾「${name}」`) && cwd === from) openFolder(d);   // 等待期間你換到別的資料夾，就不強制跳過去
};
async function moveFolder(d, newRel){
  if (newRel === d) return;
  const rename = parentOf(newRel) === parentOf(d);
  const ok = await run("移動", async () => ({
    changes: await planMoveFolder(await getTree(), d, newRel),
    message: `移動 ${d} → ${newRel}`, ok: rename ? "✓ 已重新命名" : "✓ 資料夾已移動"
  }), rename ? `重新命名資料夾「${baseName(d)}」→「${baseName(newRel)}」` : `移動資料夾「${baseName(d)}」到「${parentOf(newRel) || "最上層"}」`);
  if (ok && cwd && inFolder(cwd, d)) openFolder(newRel + cwd.slice(d.length));
}
async function renameFolder(d){
  if (needToken()) return;
  const name = await ask("重新命名資料夾", "新的名稱：", baseName(d));
  if (name === null || name === baseName(d)) return;
  if (!validName(name)) return toast(BAD_NAME);
  moveFolder(d, join(parentOf(d), name));
}
async function moveFolderTo(d){
  if (needToken()) return;
  const t = await pickFolder(`移動資料夾「${baseName(d)}」`, d);
  if (t === null || t === parentOf(d)) return;
  moveFolder(d, join(t, baseName(d)));
}
async function deleteFolder(d){
  if (needToken()) return;
  let tree;
  try { tree = await getTree(); } catch(e){ return toast("✗ " + e.message); }
  const blobs = blobsUnder(tree, relPath(d)), pages = blobs.filter(b => isHtml(b.path)).length;
  if (!confirm(`確定要刪除「${d}」嗎？\n裡面的 ${pages} 個網頁（共 ${blobs.length} 個檔案）都會一起刪除。\n之後還是可以從 GitHub 的 commit 紀錄救回來。`)) return;
  const ok = await run("刪除", async () => ({
    changes: planDeleteFolder(await getTree(), d), message: `刪除資料夾 ${d}`, ok: "✓ 已刪除"
  }), `刪除資料夾「${baseName(d)}」（${blobs.length} 個檔案）`);
  if (ok && cwd && inFolder(cwd, d)) openFolder(parentOf(d));
}

/* ---------- 批量管理 ---------- */
// 進出多選、全選都只改打勾的樣子，不重畫整個畫面（重畫會讓所有網頁縮圖重新載入，手機上很耗流量）
const syncSelMarks = () => document.querySelectorAll(".card[data-key]").forEach(c => c.classList.toggle("selected", SEL.has(c.dataset.key)));
function setSelecting(on){
  selecting = on; SEL.clear();
  document.body.classList.toggle("selecting", on);
  syncSelMarks(); closeMenu(); updateSelbar();
}
function toggleSel(key, el){
  SEL.has(key) ? SEL.delete(key) : SEL.add(key);
  el.classList.toggle("selected", SEL.has(key));
  updateSelbar();
}
const selFiles = () => [...SEL].filter(k => k.startsWith("f:")).map(k => ALL.find(x => x.rel === k.slice(2))).filter(Boolean);
// 移動、刪除用：多檔案網頁算資料夾；資料夾裡面的東西如果也被選到，只處理外層那個
function selTargets(){
  const files = selFiles();
  const dirs = new Set([...SEL].filter(k => k.startsWith("d:")).map(k => k.slice(2)));
  files.forEach(f => { if (asProj(f)) dirs.add(f.project); });
  const top = [...dirs].filter(d => ![...dirs].some(o => o !== d && d.startsWith(o + "/")));
  return {dirs: top, files: files.filter(f => !asProj(f) && !top.some(d => inFolder(f.dir, d)))};
}
function updateSelbar(){
  const f = selFiles(), {dirs, files} = selTargets(), n = SEL.size;
  $("selCount").textContent = n ? `已選 ${n} 項` : "點卡片來選取";
  $("selAll").textContent = RENDERED.length && RENDERED.every(k => SEL.has(k)) ? "取消全選" : "全選";
  const b = s => document.querySelector(`[data-bulk="${s}"]`);
  b("move").disabled = b("del").disabled = b("dl").disabled = !(dirs.length + files.length);
  ["cat", "pin", "hide"].forEach(s => b(s).disabled = !f.length);   // 這三個只對網頁有用
  // 只改文字，不要蓋掉圖示
  b("pin").querySelector(".lbl").textContent = f.length && f.every(x => CFG.pinned.includes(x.rel)) ? "取消置頂" : "置頂";
  b("hide").querySelector(".lbl").textContent = f.length && f.every(x => CFG.hidden.includes(x.rel)) ? "顯示" : "隱藏";
}
$("selectBtn").onclick = () => { if (!needToken()) setSelecting(!selecting); };
$("selDone").onclick = () => setSelecting(false);
$("selAll").onclick = () => {
  const all = RENDERED.length && RENDERED.every(k => SEL.has(k));
  RENDERED.forEach(k => all ? SEL.delete(k) : SEL.add(k));
  syncSelMarks(); updateSelbar();
};
// 排進佇列後馬上離開多選模式，不用等它做完就能繼續操作
function runBulk(label, fn, desc){ const p = run(label, fn, desc); setSelecting(false); return p; }

const BULK = {
  async move(){
    const {dirs, files} = selTargets(), total = dirs.length + files.length;
    const t = await pickFolder(`移動 ${total} 個項目`);
    if (t === null) return;
    if (dirs.some(d => inFolder(t, d))) return toast("不能把資料夾移到它自己裡面");
    runBulk("移動", async () => {
      const tree = await getTree(), changes = [];
      let moved = 0;
      for (const it of files) if (it.dir !== t){ changes.push(...await planMoveFile(tree, it, join(t, it.file))); moved++; }
      for (const d of dirs) if (parentOf(d) !== t){ changes.push(...await planMoveFolder(tree, d, join(t, baseName(d)))); moved++; }
      if (!moved) return null;
      return {changes, message: `移動 ${moved} 個項目到 ${relPath(t)}`,
        ok: `✓ 已把 ${moved} 個項目移到「${t || "最上層"}」${moved < total ? `（${total - moved} 個本來就在那裡）` : ""}`};
    }, `移動 ${total} 個項目到「${t || "最上層"}」`);
  },
  async del(){
    const {dirs, files} = selTargets(), total = dirs.length + files.length;
    let tree;
    try { tree = await getTree(); } catch(e){ return toast("✗ " + e.message); }
    const inner = dirs.reduce((s, d) => s + blobsUnder(tree, relPath(d)).length, 0);
    const parts = [files.length && `${files.length} 個網頁`, dirs.length && `${dirs.length} 個資料夾（裡面共 ${inner} 個檔案）`].filter(Boolean);
    if (!confirm(`確定要刪除 ${parts.join("和")}嗎？\n之後還是可以從 GitHub 的 commit 紀錄救回來。`)) return;
    runBulk("刪除", async () => {
      const fresh = await getTree();
      const changes = [...files.flatMap(planDeleteFile), ...dirs.flatMap(d => planDeleteFolder(fresh, d))];
      return {changes, message: `刪除 ${total} 個項目`, ok: `✓ 已刪除 ${total} 個項目`};
    }, `刪除 ${total} 個項目`);
  },
  async cat(){
    const files = selFiles();
    const cats = [...new Set(ALL.map(x => x.category))].filter(c => c !== "未分類").sort(cmp);
    const name = await ask(`設定 ${files.length} 個網頁的分類`,
      `分類名稱（留空 = 未分類）${cats.length ? "。現有：" + cats.join("、") : ""}`);
    if (name === null) return;
    runBulk("更新分類", async report => {
      const m = treeMap(await getTree());
      report(`讀取 ${files.length} 個網頁…`);
      const changes = await mapPool(files, 4, async it => {
        const n = m.get(it.path);
        if (!n) throw new Error(`找不到 ${it.rel}`);
        return {path: it.path, content: setMeta(await readBlobText(n.sha), "name", "category", name)};
      });
      return {changes, message: `設定 ${files.length} 個網頁的分類為「${name || "未分類"}」`,
        ok: `✓ 已把 ${files.length} 個網頁的分類改成「${name || "未分類"}」`};
    }, `把 ${files.length} 個網頁的分類改成「${name || "未分類"}」`);
  },
  pin(){ bulkToggle("pinned", "置頂"); },
  hide(){ bulkToggle("hidden", "隱藏"); },
  // 多選下載：全部打包成一個 zip；同名的項目會自動加上 (2)、(3)
  dl(){
    const {dirs, files} = selTargets(), total = dirs.length + files.length;
    const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    const zipName = total === 1 && dirs.length ? baseName(dirs[0]) + ".zip" : `網頁下載-${stamp}.zip`;
    download(`下載 ${total} 個項目（${zipName}）`, tree => {
      const used = new Set(), m = treeMap(tree), out = [];
      const uniq = n => {
        let name = n, k = 2;
        const dot = n.lastIndexOf("."), stem = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : "";
        while (used.has(name)) name = `${stem} (${k++})${ext}`;
        used.add(name); return name;
      };
      files.forEach(it => { const n = m.get(it.path); if (n) out.push({sha: n.sha, name: uniq(it.file)}); });
      dirs.forEach(dir => out.push(...folderEntries(tree, dir, uniq(baseName(dir)))));
      return out;
    }, zipName);
    setSelecting(false);
  }
};
// 全部都已置頂（或隱藏）就全部取消，否則全部加上；只存一次 portal.json
async function bulkToggle(key, label){
  if (needToken()) return;
  const files = selFiles(), allIn = files.every(x => CFG[key].includes(x.rel)), before = [...CFG[key]];
  files.forEach(x => {
    const i = CFG[key].indexOf(x.rel);
    if (allIn && i >= 0) CFG[key].splice(i, 1);
    if (!allIn && i < 0) CFG[key].push(x.rel);
  });
  try { await saveConfig(); toast(`✓ 已${allIn ? "取消" : ""}${label} ${files.length} 個網頁`); setSelecting(false); applyFilter(); }
  catch(e){ CFG[key] = before; toast("✗ 儲存失敗：" + e.message); }
}
document.querySelectorAll("[data-bulk]").forEach(b => b.onclick = () => BULK[b.dataset.bulk]());

/* ---------- 編輯網頁資訊（標題、分類、描述、縮圖、檔名）---------- */
function insertHead(html, tag){
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${tag}\n</head>`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, m => `${m}\n<head>\n${tag}\n</head>`);
  return `${tag}\n${html}`;
}
function setTitle(html, t){
  const tag = `<title>${escText(t)}</title>`, re = /<title[^>]*>[\s\S]*?<\/title>/i;
  return re.test(html) ? html.replace(re, () => tag) : insertHead(html, tag);
}
function setMeta(html, attr, key, value){
  const re = new RegExp(`<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${key}["'][^>]*>[ \\t]*\\n?`, "i");
  const tag = `<meta ${attr}="${key}" content="${escAttr(value)}">`;
  if (re.test(html)) return html.replace(re, () => value ? tag + "\n" : "");
  return value ? insertHead(html, tag) : html;
}
function openInfo(it){
  if (needToken()) return;
  const proj = asProj(it);
  openModal(proj ? "網頁資訊（index.html）" : "網頁資訊", `<div class="form">
    <label id="iFileRow">檔名<input id="iFile"></label>
    <label>標題<input id="iTitle"></label>
    <label>分類（可選現有的，也可以打新的）<input id="iCat" list="catList"><datalist id="catList"></datalist></label>
    <label>描述<textarea id="iDesc" rows="3"></textarea></label>
    <label>縮圖：圖片網址，或相對於這個網頁的路徑，例如 <code>cover.png</code>（留空 = 自動預覽）<input id="iImg"></label>
    <div class="row"><button class="btn primary" id="iSave">儲存到 GitHub</button></div></div>`);
  $("iFileRow").hidden = proj;   // 多檔案網頁要改名請用「重新命名資料夾」
  $("iFile").value = it.file; $("iTitle").value = it.title;
  $("iCat").value = it.category === "未分類" ? "" : it.category;
  $("iDesc").value = it.descMeta; $("iImg").value = it.imageRaw;
  [...new Set(ALL.map(x => x.category))].forEach(c => {
    const o = document.createElement("option"); o.value = c; $("catList").appendChild(o);
  });
  $("iSave").onclick = () => {
    let name = proj ? it.file : $("iFile").value.trim();
    if (!/\.html?$/i.test(name)) name += ".html";
    if (!validName(name)) return toast(BAD_NAME);
    const v = {title: $("iTitle").value.trim() || name.replace(/\.html?$/i, ""), desc: $("iDesc").value.trim(),
               cat: $("iCat").value.trim(), img: $("iImg").value.trim()};
    // 排進佇列就關掉表單，不用等；輪到它時才讀最新的檔案來改
    movePage(it, join(it.dir, name), html => {
      html = setTitle(html, v.title);
      html = setMeta(html, "name", "description", v.desc);
      html = setMeta(html, "name", "category", v.cat);
      return setMeta(html, "property", "og:image", v.img);
    });
    closeModal();
  };
}

/* ---------- 程式碼編輯器 + 版本紀錄 ---------- */
let editing = null, editDir = "", editSeq = 0;
const template = dir => `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>新網頁</title>
<meta name="description" content="這裡寫一句描述">
<meta name="category" content="未分類">
</head>
<body>
<h1>新網頁</h1>
<p>開始寫內容吧。</p>
<a href="${"../".repeat(depthOf(dir))}index.html">← 回入口</a>
</body>
</html>`;

async function openEditor(it){
  if (needToken()) return;
  editing = it; editDir = it ? it.dir : cwd; editSeq++;
  $("eSave").disabled = false;
  $("eTitle").textContent = it ? "編輯程式碼" : `新增網頁到「${editDir || "最上層"}」`;
  $("eName").value = it ? it.file : "new-page.html";
  $("eName").disabled = !!it;
  $("eHist").hidden = !it;
  $("eText").value = eOriginal = it ? "讀取中…" : template(editDir);
  setEditorPane("code");
  $("editorView").classList.add("open");
  document.body.classList.add("noscroll");
  pushOverlay();
  if (it){
    try { $("eText").value = await readFile(it.path); }
    catch(e){ $("eText").value = ""; toast("讀取失敗：" + e.message); }
    eOriginal = $("eText").value;
  }
  updatePreview();
}
// 加上 <base>，讓預覽裡的相對路徑（app.js、圖片）跟真正的網頁一樣
function updatePreview(){
  const dirUrl = new URL(encPath(relPath(editDir ? editDir + "/" : "")), location.href).href;
  const base = `<base href="${escAttr(dirUrl)}">`, html = $("eText").value;
  $("ePreview").srcdoc = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + base) : base + html;
}
$("eText").addEventListener("input", () => { clearTimeout(updatePreview.t); updatePreview.t = setTimeout(updatePreview, 400); });
$("eText").addEventListener("keydown", e => {
  if (e.key === "Tab"){ e.preventDefault(); document.execCommand("insertText", false, "  "); }
  if ((e.ctrlKey || e.metaKey) && e.key === "s"){ e.preventDefault(); $("eSave").click(); }
});
$("eClose").onclick = () => closeAll();
$("newPage").onclick = () => openEditor(null);
$("eSave").onclick = async () => {
  let name = $("eName").value.trim();
  if (!/\.html?$/i.test(name)) name += ".html";
  if (!validName(name)) return toast(BAD_NAME);
  const path = editing ? editing.path : relPath(join(editDir, name)), isEdit = !!editing;
  if (!isEdit && await getSha(path) && !confirm(`${name} 已存在，要覆蓋嗎？`)) return;
  const text = $("eText").value, session = ++editSeq;
  if (queueRunning) toast("已排進佇列，等前面的動作做完就會儲存");
  $("eSave").disabled = true;   // 避免連按兩次存兩遍
  const ok = await run("儲存", async () => {
    // 輪到它時檔案如果已經被前面的動作移走或刪掉，就不要在舊位置又生出一份
    if (isEdit && !treeMap(await getTree()).has(path)) throw new Error(`找不到 ${path}，可能已經被移動或刪除了，請複製內容後重新打開`);
    return {changes: [{path, content: text}], message: `${isEdit ? "編輯" : "新增"} ${path}`, ok: "✓ 已儲存"};
  }, `${isEdit ? "儲存" : "新增"}「${name}」`);
  if (session === editSeq) $("eSave").disabled = false;
  // 存好時，編輯器如果還開著同一份、內容也沒再改，才自動關掉（等待期間你可能已經關掉或打開別的檔案）
  if (ok && session === editSeq && $("editorView").classList.contains("open") && $("eText").value === text){
    eOriginal = text; closeAll();
  }
};
$("eHist").onclick = async () => {
  if (!editing) return;
  const path = editing.path;
  openModal("版本紀錄", '<p class="hint">讀取中…</p>');
  try{
    const list = await commitsOf(path, 30);
    $("mBody").innerHTML = `<p class="hint">選一個版本載入編輯器，確認沒問題再按「儲存」才會真正還原。</p><ul class="hist"></ul>`;
    list.forEach((c, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<div><span></span><small></small></div><button class="btn">${i === 0 ? "目前版本" : "載入"}</button>`;
      li.querySelector("span").textContent = c.commit.message.split("\n")[0];
      li.querySelector("small").textContent =
        new Date(c.commit.committer.date).toLocaleString("zh-TW") + " · " + (c.commit.author?.name || "");
      li.querySelector("button").onclick = async () => {
        try{
          $("eText").value = await readFile(path, c.sha);
          updatePreview(); closeModal();
          toast(i === 0 ? "已載入目前版本" : "已載入舊版本，按「儲存」才會還原");
        }catch(e){ toast("✗ 讀取失敗：" + e.message); }
      };
      $("mBody").querySelector(".hist").appendChild(li);
    });
  }catch(e){ $("mBody").innerHTML = `<p class="hint">讀取失敗：${escText(e.message)}</p>`; }
};

/* ---------- 下載（只有管理模式）----------
   單一網頁直接存成 .html；多檔案網頁、資料夾、多選的項目打包成 .zip。
   打包完全在瀏覽器裡做，檔案不會經過其他網站。下載只是讀取，不用排隊，會直接顯示在進度面板。 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++){ let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b){ let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
// 產生 ZIP（不壓縮，檔名用 UTF-8，中文檔名在 Windows / Mac 都能正常顯示）
function makeZip(files){
  const enc = new TextEncoder(), parts = [], central = [];
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let offset = 0;
  for (const f of files){
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
    h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true);
    parts.push(h.buffer, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
    c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(c.buffer, name);
    offset += 30 + name.length + size;
  }
  const cSize = central.reduce((s, b) => s + b.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cSize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, e.buffer], {type: "application/zip"});
}
const b64ToBytes = b => Uint8Array.from(atob(b.replace(/\n/g, "")), c => c.charCodeAt(0));
const fmtSize = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
function saveBlob(blob, name){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// 在進度面板顯示一筆「不用排隊」的工作
function trackTask(desc){
  const t = {id: ++taskSeq, label: "下載", desc, status: "running", detail: "準備中…", pct: 5, resolve(){}};
  TASKS.push(t); showTasksPanel(); renderTasks();
  return {
    set(detail, pct){ t.detail = detail; if (pct != null) t.pct = pct; renderTasks(); },
    done(msg){ t.status = "done"; t.detail = msg; t.pct = 100; renderTasks(); },
    fail(msg){ t.status = "failed"; t.detail = msg; $("tasks").classList.remove("min"); renderTasks(); toast("✗ 下載失敗：" + msg); }
  };
}
// build(tree) 回傳 [{sha, name}]；zipName 是 null 時直接存成單一檔案
async function download(desc, build, zipName){
  if (needToken()) return;
  const tk = trackTask(desc);
  try{
    const entries = await build(await getTree());
    if (!entries.length) throw new Error("裡面沒有可以下載的檔案");
    let done = 0;
    const files = await mapPool(entries, 4, async e => {
      const data = b64ToBytes((await gh(`/git/blobs/${e.sha}`)).content);
      tk.set(`讀取檔案 ${++done}/${entries.length}`, 5 + Math.round(done / entries.length * 85));
      return {name: e.name, data};
    });
    tk.set("打包中…", 95);
    const blob = zipName ? makeZip(files) : new Blob([files[0].data], {type: "text/html"});
    const name = zipName || files[0].name;
    saveBlob(blob, name);
    tk.done(`✓ 已下載 ${name}（${files.length > 1 ? files.length + " 個檔案，" : ""}${fmtSize(blob.size)}）`);
  }catch(e){ tk.fail(e.message); }
}
// 資料夾裡的檔案（不含佔位用的 .keep），放在 zip 裡的「prefix/…」
function folderEntries(tree, d, prefix = baseName(d)){
  const pre = relPath(d);
  return blobsUnder(tree, pre).filter(n => baseName(n.path) !== ".keep")
    .map(n => ({sha: n.sha, name: prefix + n.path.slice(pre.length)}));
}
function downloadFile(it){
  download(`下載「${it.file}」`, tree => {
    const n = treeMap(tree).get(it.path);
    if (!n) throw new Error(`找不到 ${it.rel}，可能已經被移動或刪除了`);
    return [{sha: n.sha, name: it.file}];
  }, null);
}
function downloadFolder(d){
  download(`下載「${baseName(d)}」.zip`, tree => folderEntries(tree, d), baseName(d) + ".zip");
}

/* ---------- 手機：編輯器的「程式碼 / 預覽」切換、右下角「＋」---------- */
function setEditorPane(pane){
  document.querySelectorAll(".etabs button").forEach(x => x.classList.toggle("on", x.dataset.pane === pane));
  $("editorView").querySelector(".editor").classList.toggle("show-preview", pane === "preview");
  if (pane === "preview") updatePreview();
}
document.querySelectorAll(".etabs button").forEach(b => b.onclick = () => setEditorPane(b.dataset.pane));
$("fab").onclick = e => showMenu("__fab__", e.currentTarget, [
  ["📁", "新增資料夾", () => $("newFolder").click()],
  ["📄", "新增網頁", () => $("newPage").click()],
  ["⬆", "上傳檔案", () => { if (!needToken()) $("fileInput").click(); }],
  "-",
  ["☑", "多選（批量管理）", () => $("selectBtn").click()]
], `新增到「${cwd || "最上層"}」`);

load();
