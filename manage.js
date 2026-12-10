/* =========================================================
   網頁入口：管理功能（需要 GitHub Token）
   ========================================================= */

/* ---------- 寫入（一次只做一件，避免互相衝突）---------- */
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
function deleteFile(path){
  return serial(async () => {
    const sha = await getSha(path);
    if (!sha) throw new Error("找不到檔案");
    const body = {message: `刪除 ${path}`, sha};
    if (branch()) body.branch = branch();
    return gh(`/contents/${encPath(path)}`, {method: "DELETE", body: JSON.stringify(body)});
  });
}
const saveConfig = () => putFile(CONFIG.configFile, textToB64(JSON.stringify(CFG, null, 2) + "\n"), "更新入口設定");

// pages.json（備用清單）跟 pages/ 保持一致
async function syncManifest(){
  try{
    const pre = CONFIG.folder + "/";
    const names = (await getTree())
      .filter(n => n.type === "blob" && n.path.startsWith(pre) && /\.html?$/i.test(n.path))
      .map(n => n.path.slice(pre.length)).sort();
    let old = null;
    try { old = JSON.parse(await readFile("pages.json")).map(x => typeof x === "string" ? x : x.file).sort(); } catch(e){}
    if (old && JSON.stringify(old) === JSON.stringify(names)) return;
    await putFile("pages.json", textToB64(JSON.stringify(names, null, 2) + "\n"), "更新 pages.json");
  }catch(e){}
}
async function ensureNoJekyll(){
  if (!(await getSha(".nojekyll"))) await putFile(".nojekyll", "", "加入 .nojekyll");
}
// 置頂 / 隱藏清單裡的路徑跟著改名或刪除（save=false 時先記著，最後用 flushConfig 一次存）
let cfgDirty = false;
async function renameKeys(fn, save = true){
  ["pinned", "hidden"].forEach(k => {
    const next = CFG[k].map(fn).filter(Boolean);
    if (JSON.stringify(next) !== JSON.stringify(CFG[k])){ CFG[k] = next; cfgDirty = true; }
  });
  if (save) await flushConfig();
}
async function flushConfig(){ if (cfgDirty){ cfgDirty = false; await saveConfig(); } }
// 檔案換到不同深度的資料夾時，修正指向 pages/ 外面的相對路徑（例如 ../index.html、../images/）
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
    const opts = ["", ...[...FOLDERS].sort(cmp)].filter(f => !exclude || (f !== exclude && !f.startsWith(exclude + "/")));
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

/* ---------- 登入狀態、外觀 ---------- */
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

// 置頂 / 隱藏
async function toggleList(key, it){
  if (needToken()) return;
  const arr = CFG[key], i = arr.indexOf(it.rel);
  i >= 0 ? arr.splice(i, 1) : arr.push(it.rel);
  applyFilter();
  try { await saveConfig(); toast(key === "pinned" ? (i >= 0 ? "已取消置頂" : "📌 已置頂") : (i >= 0 ? "👁 已重新顯示" : "🙈 已隱藏，只有管理模式看得到")); }
  catch(e){ i >= 0 ? arr.splice(i, 0, it.rel) : arr.pop(); applyFilter(); toast("✗ 儲存失敗：" + e.message); }
}

/* ---------- 上傳（拖進視窗或按「⬆ 上傳」，放進目前的資料夾）---------- */
async function uploadFiles(files, dir = cwd){
  if (needToken()) return;
  let done = 0;
  for (const f of files){
    const isHtml = /\.html?$/i.test(f.name), isImg = f.type.startsWith("image/");
    if (!isHtml && !isImg){ toast(`略過 ${f.name}（只接受 HTML 和圖片）`); continue; }
    if (!validName(f.name)){ toast(`略過 ${f.name}：${BAD_NAME}`); continue; }
    const path = isHtml ? relPath(join(dir, f.name)) : `${CONFIG.imageFolder}/${f.name}`;
    toast(`上傳中：${f.name}…`);
    try { await putFile(path, toB64(new Uint8Array(await f.arrayBuffer())), `上傳 ${path}`); done++; }
    catch(e){ toast(`✗ ${f.name}：${e.message}`); break; }
  }
  if (!done) return;
  await syncManifest();
  toast(`✓ 已上傳 ${done} 個檔案！GitHub Pages 約 1 分鐘後更新`);
  load();
}
$("uploadBtn").onclick = () => { if (!needToken()) $("fileInput").click(); };
$("fileInput").onchange = e => { uploadFiles([...e.target.files]); e.target.value = ""; };

let dragRel = null;   // 正在拖的網頁卡片
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
let dzCount = 0;
const hideDZ = () => { dzCount = 0; $("dropzone").classList.remove("on"); };
addEventListener("dragenter", e => {
  if (dragRel || !hasFiles(e)) return;
  dzCount++;
  $("dropzone").textContent = isAdmin()
    ? `放開以上傳到「${cwd ? "📁 " + cwd : "🏠 最上層"}」，或拖到某個資料夾上`
    : "要上傳檔案，請先打開右上角的「⚙ 管理」";
  $("dropzone").classList.add("on");
});
addEventListener("dragleave", e => { if (hasFiles(e) && --dzCount <= 0) hideDZ(); });
// 一律攔下拖進來的檔案，避免瀏覽器直接打開檔案、離開入口
addEventListener("dragover", e => { if (!dragRel && hasFiles(e)) e.preventDefault(); });
addEventListener("drop", e => {
  if (!hasFiles(e) || dragRel) return;
  e.preventDefault(); hideDZ();
  if (isAdmin()) uploadFiles([...e.dataTransfer.files]);
  else toast("要上傳檔案，請先打開右上角的「⚙ 管理」");
});

/* ---------- 拖卡片到資料夾 = 移動 ---------- */
function makeDraggable(c, it){
  if (!canManage()) return;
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
    // 從電腦拖檔案到資料夾上 = 直接上傳到那個資料夾
    if (!dragRel){ hideDZ(); return uploadFiles([...e.dataTransfer.files], dir); }
    const it = ALL.find(x => x.rel === dragRel); dragRel = null;
    if (it && it.dir !== dir) movePage(it, join(dir, it.file));
  });
}

/* ---------- 網頁：移動、改名、刪除 ---------- */
// 核心動作：只搬檔案，不重新整理畫面（單筆和批量都用這個）
async function moveFileCore(it, newRel, html = null){
  const newPath = relPath(newRel);
  let src = html ?? await readFile(it.path);
  src = adjustLinks(src, depthOf(it.dir), depthOf(parentOf(newRel)));
  if (newPath === it.path){ await putFile(it.path, textToB64(src), `更新資訊 ${it.path}`); return false; }
  if (await getSha(newPath)) throw new Error(`「${newRel}」已經有同名的檔案`);
  await putFile(newPath, textToB64(src), `移動 ${it.rel} → ${newRel}`);
  await deleteFile(it.path);
  await renameKeys(k => k === it.rel ? newRel : k, false);
  return true;
}
async function movePage(it, newRel, html = null){
  if (needToken()) return false;
  try{
    if (relPath(newRel) !== it.path) toast("移動中…");
    const moved = await moveFileCore(it, newRel, html);
    await flushConfig();
    if (moved){ await syncManifest(); toast(`✓ 已移到「${parentOf(newRel) || "最上層"}」`); }
    else toast("✓ 已儲存！GitHub Pages 約 1 分鐘後更新");
    load(); return true;
  }catch(e){ await flushConfig().catch(() => {}); toast("✗ 失敗：" + e.message); return false; }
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
  try{
    await deleteFile(it.path);
    await renameKeys(k => k === it.rel ? null : k);
    await syncManifest();
    toast("✓ 已刪除"); load();
  }catch(e){ toast("✗ 刪除失敗：" + e.message); }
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
  try{
    await putFile(relPath(d) + "/.keep", "", `新增資料夾 ${d}`);
    FOLDERS.add(d); toast(`✓ 已建立資料夾「${name}」`); openFolder(d); load();
  }catch(e){ toast("✗ 建立失敗：" + e.message); }
};
async function filesUnder(d){
  const pre = relPath(d) + "/";
  return (await getTree()).filter(n => n.type === "blob" && n.path.startsWith(pre));
}
async function moveFolderCore(d, newRel, progress = () => {}){
  if (newRel.startsWith(d + "/")) throw new Error("不能把資料夾移到它自己裡面");
  if (FOLDERS.has(newRel)) throw new Error(`「${newRel}」已經有同名的資料夾`);
  const blobs = await filesUnder(d), oldPre = relPath(d), newPre = relPath(newRel);
  const delta = depthOf(newRel) - depthOf(d);
  for (let i = 0; i < blobs.length; i++){
    const b = blobs[i];
    progress(i + 1, blobs.length);
    let b64 = await readRaw(b.path);
    if (delta && /\.html?$/i.test(b.path)){
      const fd = depthOf(parentOf(b.path.slice(CONFIG.folder.length + 1)));
      b64 = textToB64(adjustLinks(b64ToText(b64), fd, fd + delta));
    }
    await putFile(newPre + b.path.slice(oldPre.length), b64, `移動 ${d} → ${newRel}`);
    await deleteFile(b.path);
  }
  await renameKeys(k => k.startsWith(d + "/") ? newRel + k.slice(d.length) : k, false);
  if (cwd && inFolder(cwd, d)) cwd = newRel + cwd.slice(d.length);
}
async function moveFolder(d, newRel){
  if (needToken() || newRel === d) return;
  try{
    await moveFolderCore(d, newRel, (i, n) => toast(`移動中 ${i}/${n}…`));
    await flushConfig(); await syncManifest();
    toast("✓ 資料夾已移動");
    openFolder(cwd); load();
  }catch(e){ await flushConfig().catch(() => {}); toast("✗ 失敗：" + e.message + "（可能只搬了一部分，請重新整理後檢查）"); load(); }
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
async function deleteFolderCore(d, blobs, progress = () => {}){
  for (let i = 0; i < blobs.length; i++){ progress(i + 1, blobs.length); await deleteFile(blobs[i].path); }
  await renameKeys(k => k.startsWith(d + "/") ? null : k, false);
  if (cwd && inFolder(cwd, d)) cwd = parentOf(d);
}
async function deleteFolder(d){
  if (needToken()) return;
  try{
    const blobs = await filesUnder(d);
    const pages = blobs.filter(b => /\.html?$/i.test(b.path)).length;
    if (!confirm(`確定要刪除資料夾「${d}」嗎？\n裡面的 ${pages} 個網頁（共 ${blobs.length} 個檔案）都會一起刪除。\n之後還是可以從 GitHub 的 commit 紀錄救回來。`)) return;
    await deleteFolderCore(d, blobs, (i, n) => toast(`刪除中 ${i}/${n}…`));
    await flushConfig(); await syncManifest();
    toast("✓ 資料夾已刪除");
    openFolder(cwd); load();
  }catch(e){ await flushConfig().catch(() => {}); toast("✗ 刪除失敗：" + e.message); load(); }
}

/* ---------- 批量管理 ---------- */
function setSelecting(on){
  selecting = on; SEL.clear();
  document.body.classList.toggle("selecting", on);
  closeMenu(); applyFilter(); updateSelbar();
}
function toggleSel(key, el){
  SEL.has(key) ? SEL.delete(key) : SEL.add(key);
  el.classList.toggle("selected", SEL.has(key));
  updateSelbar();
}
const selFiles = () => [...SEL].filter(k => k.startsWith("f:")).map(k => ALL.find(x => x.rel === k.slice(2))).filter(Boolean);
// 選到的資料夾裡如果還有選到子資料夾，只算最外層那個（它會一起處理）
const selDirs = () => {
  const ds = [...SEL].filter(k => k.startsWith("d:")).map(k => k.slice(2));
  return ds.filter(d => !ds.some(o => o !== d && d.startsWith(o + "/")));
};
function updateSelbar(){
  const f = selFiles(), d = selDirs(), n = f.length + d.length;
  $("selCount").textContent = n ? `已選 ${n} 項` : "點卡片來選取";
  $("selAll").textContent = RENDERED.length && RENDERED.every(k => SEL.has(k)) ? "取消全選" : "全選";
  const b = s => document.querySelector(`[data-bulk="${s}"]`);
  b("move").disabled = b("del").disabled = !n;
  ["cat", "pin", "hide"].forEach(s => b(s).disabled = !f.length);   // 這三個只對網頁有用
  b("pin").textContent = f.length && f.every(x => CFG.pinned.includes(x.rel)) ? "📌 取消置頂" : "📌 置頂";
  b("hide").textContent = f.length && f.every(x => CFG.hidden.includes(x.rel)) ? "👁 顯示" : "🙈 隱藏";
}
$("selectBtn").onclick = () => { if (!needToken()) setSelecting(!selecting); };
$("selDone").onclick = () => setSelecting(false);
$("selAll").onclick = () => {
  const all = RENDERED.length && RENDERED.every(k => SEL.has(k));
  RENDERED.forEach(k => all ? SEL.delete(k) : SEL.add(k));
  applyFilter();
};

let bulkBusy = false;
async function bulk(fn){
  if (needToken() || bulkBusy) return;
  bulkBusy = true; document.body.classList.add("busy");
  let fail = [], ok = "";
  try { ({fail = [], ok = ""} = (await fn()) || {}); }
  catch(e){ fail = [e.message]; }
  if (ok || fail.length){
    await flushConfig().catch(() => {});
    await syncManifest();
    toast(fail.length ? `完成，但有 ${fail.length} 個失敗：${fail.slice(0, 3).join("、")}${fail.length > 3 ? "…" : ""}` : ok);
    setSelecting(false); openFolder(cwd); load();
  }
  bulkBusy = false; document.body.classList.remove("busy");
}
const errName = (name, e) => `${name}（${e.message}）`;

const BULK = {
  async move(){
    const dirs = selDirs(), files = selFiles().filter(it => !dirs.some(d => inFolder(it.dir, d)));
    const t = await pickFolder(`移動 ${files.length + dirs.length} 個項目`);
    if (t === null) return;
    if (dirs.some(d => inFolder(t, d))){ toast("不能把資料夾移到它自己裡面"); return; }
    const total = files.length + dirs.length, fail = [];
    let i = 0;
    for (const it of files){
      toast(`移動中 ${++i}/${total}：${it.file}`);
      if (it.dir === t) continue;
      try { await moveFileCore(it, join(t, it.file)); } catch(e){ fail.push(errName(it.file, e)); }
    }
    for (const d of dirs){
      const step = ++i;
      if (parentOf(d) === t) continue;
      try { await moveFolderCore(d, join(t, baseName(d)), (a, n) => toast(`移動中 ${step}/${total}：📁 ${baseName(d)}（${a}/${n}）`)); }
      catch(e){ fail.push(errName(baseName(d), e)); }
    }
    return {fail, ok: `✓ 已把 ${total} 個項目移到「${t || "最上層"}」`};
  },
  async del(){
    const dirs = selDirs(), files = selFiles().filter(it => !dirs.some(d => inFolder(it.dir, d)));
    const blobs = {};
    for (const d of dirs) blobs[d] = await filesUnder(d);
    const inner = dirs.reduce((s, d) => s + blobs[d].length, 0);
    const parts = [files.length && `${files.length} 個網頁`, dirs.length && `${dirs.length} 個資料夾（裡面共 ${inner} 個檔案）`].filter(Boolean);
    if (!confirm(`確定要刪除 ${parts.join("和")}嗎？\n之後還是可以從 GitHub 的 commit 紀錄救回來。`)) return;
    const total = files.length + dirs.length, fail = [];
    let i = 0;
    for (const it of files){
      toast(`刪除中 ${++i}/${total}：${it.file}`);
      try { await deleteFile(it.path); await renameKeys(k => k === it.rel ? null : k, false); }
      catch(e){ fail.push(errName(it.file, e)); }
    }
    for (const d of dirs){
      const step = ++i;
      try { await deleteFolderCore(d, blobs[d], (a, n) => toast(`刪除中 ${step}/${total}：📁 ${baseName(d)}（${a}/${n}）`)); }
      catch(e){ fail.push(errName(baseName(d), e)); }
    }
    return {fail, ok: `✓ 已刪除 ${total} 個項目`};
  },
  async cat(){
    const files = selFiles();
    const cats = [...new Set(ALL.map(x => x.category))].filter(c => c !== "未分類").sort(cmp);
    const name = await ask(`設定 ${files.length} 個網頁的分類`,
      `分類名稱（留空 = 未分類）${cats.length ? "。現有：" + cats.join("、") : ""}`);
    if (name === null) return;
    const fail = [];
    for (let i = 0; i < files.length; i++){
      const it = files[i];
      toast(`更新中 ${i + 1}/${files.length}：${it.file}`);
      try { await putFile(it.path, textToB64(setMeta(await readFile(it.path), "name", "category", name)), `設定分類 ${it.rel}`); }
      catch(e){ fail.push(errName(it.file, e)); }
    }
    return {fail, ok: `✓ 已把 ${files.length} 個網頁的分類改成「${name || "未分類"}」`};
  },
  pin(){ return bulkToggle("pinned", "置頂"); },
  hide(){ return bulkToggle("hidden", "隱藏"); }
};
// 全部都已置頂（或隱藏）就全部取消，否則全部加上；只需要存一次 portal.json
async function bulkToggle(key, label){
  const files = selFiles(), allIn = files.every(x => CFG[key].includes(x.rel));
  const before = [...CFG[key]];
  files.forEach(x => {
    const i = CFG[key].indexOf(x.rel);
    if (allIn && i >= 0) CFG[key].splice(i, 1);
    if (!allIn && i < 0) CFG[key].push(x.rel);
  });
  try { await saveConfig(); }
  catch(e){ CFG[key] = before; return {fail: [e.message]}; }
  return {ok: `✓ 已${allIn ? "取消" : ""}${label} ${files.length} 個網頁`};
}
document.querySelectorAll("[data-bulk]").forEach(b => b.onclick = () => bulk(BULK[b.dataset.bulk]));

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
  const imgHint = `${"../".repeat(depthOf(it.dir))}${CONFIG.imageFolder}/檔名.png`;
  openModal("網頁資訊", `<div class="form">
    <label>檔名<input id="iFile"></label>
    <label>標題<input id="iTitle"></label>
    <label>分類（可選現有的，也可以打新的）<input id="iCat" list="catList"><datalist id="catList"></datalist></label>
    <label>描述<textarea id="iDesc" rows="3"></textarea></label>
    <label><span>縮圖：圖片網址，或 <code></code>（留空 = 自動預覽）</span><input id="iImg"></label>
    <div class="row"><button class="btn primary" id="iSave">儲存到 GitHub</button></div></div>`);
  $("mBody").querySelector("label code").textContent = imgHint;
  $("iFile").value = it.file; $("iTitle").value = it.title;
  $("iCat").value = it.category === "未分類" ? "" : it.category;
  $("iDesc").value = it.descMeta; $("iImg").value = it.imageRaw;
  [...new Set(ALL.map(x => x.category))].forEach(c => {
    const o = document.createElement("option"); o.value = c; $("catList").appendChild(o);
  });
  $("iSave").onclick = async () => {
    let name = $("iFile").value.trim();
    if (!/\.html?$/i.test(name)) name += ".html";
    if (!validName(name)) return toast(BAD_NAME);
    $("iSave").disabled = true;
    try{
      let html = await readFile(it.path);
      html = setTitle(html, $("iTitle").value.trim() || name.replace(/\.html?$/i, ""));
      html = setMeta(html, "name", "description", $("iDesc").value.trim());
      html = setMeta(html, "name", "category", $("iCat").value.trim());
      html = setMeta(html, "property", "og:image", $("iImg").value.trim());
      if (await movePage(it, join(it.dir, name), html)) closeModal();
    }catch(e){ toast("✗ 儲存失敗：" + e.message); }
    if ($("iSave")) $("iSave").disabled = false;
  };
}

/* ---------- 程式碼編輯器 + 版本紀錄 ---------- */
let editing = null, editDir = "";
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
  editing = it; editDir = it ? it.dir : cwd;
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
// 加上 <base>，讓預覽裡的相對路徑跟真正的網頁一樣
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
  const path = editing ? editing.path : relPath(join(editDir, name));
  if (!editing && await getSha(path) && !confirm(`${name} 已存在，要覆蓋嗎？`)) return;
  $("eSave").disabled = true;
  try{
    await putFile(path, textToB64($("eText").value), `${editing ? "編輯" : "新增"} ${path}`);
    if (!editing) await syncManifest();
    toast("✓ 已儲存！GitHub Pages 約 1 分鐘後更新");
    eOriginal = $("eText").value;
    closeAll(); load();
  }catch(e){ toast("✗ 儲存失敗：" + e.message); }
  $("eSave").disabled = false;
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
  ["⬆", "上傳檔案", () => $("uploadBtn").click()],
  "-",
  ["☑", "多選（批量管理）", () => $("selectBtn").click()]
], `新增到「${cwd || "最上層"}」`);

load();
