const API = '/api';
const demoFiles = [
  { name: '工程图纸_蒸汽阀门.pdf', size: 2480000, time: '今天 14:32', id: 1 },
  { name: 'workshop-notes.txt', size: 18400, time: '今天 11:08', id: 2 },
  { name: '季度库存清单.xlsx', size: 685000, time: '昨天 19:46', id: 3 }
];
const state = { user: '', clipboard: '', files: [], page: 1, pageSize: 20, total: 0, totalPages: 1, backend: false, password: 'admin' };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const formatSize = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1073741824 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1073741824).toFixed(2)} GB`;
const toast = (message) => { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(window.toastTimer); window.toastTimer = setTimeout(() => el.classList.remove('show'), 2600); };
const setStatus = (message) => { const el = $('#clipboard-status'); el.textContent = message; clearTimeout(window.clipboardStatusTimer); window.clipboardStatusTimer = setTimeout(() => { el.textContent = ''; }, 2500); };
const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char]));

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, { credentials: 'same-origin', ...options });
  let body = null;
  try { body = await response.json(); } catch (_) {}
  if (!response.ok) { const error = new Error(body?.error || `请求失败 (${response.status})`); error.status = response.status; throw error; }
  return body;
}
function jsonOptions(method, body) { return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }; }
function showLogin() { $('#app-view').classList.add('hidden'); $('#login-view').classList.remove('hidden'); }
function showApp() {
  $('#login-view').classList.add('hidden'); $('#app-view').classList.remove('hidden');
  $('#current-user').textContent = state.user || 'admin'; $('#identity-name').textContent = state.user || 'admin'; $('#new-username').value = state.user || 'admin';
  $('#clipboard-text').value = state.clipboard; updateCharCount();
  const hash = location.hash.slice(1);
  if (['clipboard', 'files', 'user'].includes(hash)) activateTab(hash);
}
function updateCharCount() { $('#char-count').textContent = `${$('#clipboard-text').value.length.toLocaleString()} / 1,000,000`; }
function activateTab(tab) { $$('.nav-tab').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab)); $$('.tab-panel').forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === tab)); location.hash = tab; resetDrag(); if (tab === 'files' && state.backend) loadFiles(); }

function updateQuota(bytes) {
  if (typeof bytes !== 'number' || bytes < 0) return;
  $('#storage-free').textContent = formatSize(bytes);
  $('#storage-free').closest('.storage-meter').querySelector('small').textContent = '服务器磁盘可用空间';
}
function renderFiles() {
  const list = $('#file-list');
  list.innerHTML = state.files.length ? state.files.map((file) => `<div class="file-row" role="row"><span class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><span class="file-size">${formatSize(file.size)}</span><span class="file-time">${escapeHtml(file.time || '')}</span><span class="file-state">${escapeHtml(file.status || '已归档')}</span><span class="file-actions"><button data-info="${file.id}" aria-label="查看详情">i</button><button data-download="${file.id}">下载</button><button data-delete="${file.id}">删除</button></span></div>`).join('') : '<div class="file-row"><span class="file-name">暂无资料档案</span></div>';
  $('#file-total').textContent = `${state.total} 件`; $('#page-label').textContent = `第 ${state.page} / ${state.totalPages} 页`;
  $('#previous-page').disabled = state.page <= 1; $('#next-page').disabled = state.page >= state.totalPages;
}
async function loadFiles() {
  try { const data = await request(`/files?page=${state.page}`); state.files = data.items || []; state.total = data.total || 0; state.totalPages = data.total_pages || 1; updateQuota(data.free_bytes); renderFiles(); }
  catch (error) { toast(error.message); }
}
async function loadBackendData() {
  try {
    const me = await request('/me'); state.backend = true; state.user = me.username;
    const clipboard = await request('/clipboard'); state.clipboard = clipboard.content || '';
    showApp(); await loadFiles();
  } catch (error) { if (error.status === 401) { state.backend = true; showLogin(); } else state.backend = false; }
}
function showDemo() { state.user = localStorage.getItem('e5dtreepan-user') || ''; state.clipboard = localStorage.getItem('e5dtreepan-clipboard') || ''; state.files = JSON.parse(localStorage.getItem('e5dtreepan-files') || 'null') || demoFiles; state.total = state.files.length; state.totalPages = Math.max(1, Math.ceil(state.total / state.pageSize)); showApp(); renderFiles(); }

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const username = $('#login-username').value.trim(); const password = $('#login-password').value;
  if (state.backend) { try { const data = await request('/login', jsonOptions('POST', { username, password })); state.user = data.username; $('#login-error').textContent = ''; showApp(); await loadBackendData(); toast('连接已建立'); } catch (error) { $('#login-error').textContent = error.message; } return; }
  if ((username === 'admin' || username === state.user) && password === state.password) { state.user = username; localStorage.setItem('e5dtreepan-user', username); $('#login-error').textContent = ''; showDemo(); } else $('#login-error').textContent = '身份或访问密钥不正确，请重新校验。';
});
$('#logout-button').addEventListener('click', async () => { if (state.backend) { try { await request('/logout', { method: 'POST' }); } catch (_) {} state.backend = false; showLogin(); toast('连接已安全关闭'); return; } state.user = ''; localStorage.removeItem('e5dtreepan-user'); showLogin(); toast('连接已安全关闭'); });
$$('.nav-tab').forEach((button) => button.addEventListener('click', () => activateTab(button.dataset.tab)));
$('#clipboard-text').addEventListener('input', updateCharCount);
// 云剪切板高度：底部手柄自定义拉伸（鼠标/触摸），并记住上次高度
const CLIPBOARD_HEIGHT_KEY = 'e5dtreepan-clipboard-height';
const CLIPBOARD_MIN_HEIGHT = 140;
const clipboardBox = $('#clipboard-text');
const clipboardGrip = $('#clipboard-resize');
const clipboardMaxHeight = () => Math.max(CLIPBOARD_MIN_HEIGHT, Math.round(window.innerHeight * 0.85));
const clipboardHeight = () => Math.round(clipboardBox.getBoundingClientRect().height);
function storeClipboardHeight(height) { try { localStorage.setItem(CLIPBOARD_HEIGHT_KEY, String(height)); } catch (_) {} }
function applyClipboardHeight(height, persist = true) {
  const next = Math.min(clipboardMaxHeight(), Math.max(CLIPBOARD_MIN_HEIGHT, Math.round(height)));
  clipboardBox.style.height = `${next}px`;
  clipboardGrip.setAttribute('aria-valuenow', String(next));
  if (persist) storeClipboardHeight(next);
  return next;
}
(function initClipboardHeight() {
  const saved = parseInt(localStorage.getItem(CLIPBOARD_HEIGHT_KEY) || '', 10);
  if (saved > 0) applyClipboardHeight(saved, false);
  let dragging = false; let startY = 0; let startHeight = 0;
  clipboardGrip.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true; startY = event.clientY; startHeight = clipboardHeight();
    clipboardGrip.classList.add('is-active');
    document.body.classList.add('adjusting-clipboard');
    if (clipboardGrip.setPointerCapture) clipboardGrip.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  clipboardGrip.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    applyClipboardHeight(startHeight + event.clientY - startY, false);
    event.preventDefault();
  });
  const endDrag = (event) => {
    if (!dragging) return;
    dragging = false;
    clipboardGrip.classList.remove('is-active');
    document.body.classList.remove('adjusting-clipboard');
    if (clipboardGrip.hasPointerCapture && clipboardGrip.hasPointerCapture(event.pointerId)) clipboardGrip.releasePointerCapture(event.pointerId);
    storeClipboardHeight(clipboardHeight());
  };
  clipboardGrip.addEventListener('pointerup', endDrag);
  clipboardGrip.addEventListener('pointercancel', endDrag);
  clipboardGrip.addEventListener('dblclick', () => { clipboardBox.style.height = ''; storeClipboardHeight(clipboardHeight()); });
  clipboardGrip.addEventListener('keydown', (event) => {
    const delta = event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0;
    if (!delta) return;
    event.preventDefault();
    applyClipboardHeight(clipboardHeight() + delta);
  });
  // 桌面端使用原生右下角拉伸时同样记住高度
  if (window.ResizeObserver) {
    let lastHeight = clipboardHeight(); let timer = 0;
    new ResizeObserver(() => {
      const height = clipboardHeight();
      if (height === lastHeight) return;
      lastHeight = height;
      if (dragging) return;
      clearTimeout(timer); timer = setTimeout(() => storeClipboardHeight(height), 400);
    }).observe(clipboardBox);
  }
})();
async function saveClipboard() {
  const content = $('#clipboard-text').value;
  if (state.backend) {
    try { await request('/clipboard', jsonOptions('PUT', { content })); state.clipboard = content; setStatus('记录已保存'); }
    catch (error) { toast(error.message); }
  } else { state.clipboard = content; localStorage.setItem('e5dtreepan-clipboard', content); setStatus('记录已保存'); }
}
$('#save-clipboard').addEventListener('click', saveClipboard);
document.addEventListener('keydown', (event) => {
  const saveShortcut = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's';
  const clipboardVisible = !$('#app-view').classList.contains('hidden') && $('#clipboard-panel').classList.contains('active');
  if (!saveShortcut || !clipboardVisible) return;
  event.preventDefault();
  if (!event.repeat) saveClipboard();
});
$('#copy-clipboard').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#clipboard-text').value); setStatus('已复制到系统剪贴板'); } catch (_) { $('#clipboard-text').select(); document.execCommand('copy'); setStatus('已复制，请检查剪贴板'); } });
$('#clear-clipboard').addEventListener('click', async () => { if (!confirm('确定清空当前云剪切板内容吗？')) return; try { if (state.backend) await request('/clipboard', { method: 'DELETE' }); state.clipboard = ''; $('#clipboard-text').value = ''; updateCharCount(); if (!state.backend) localStorage.setItem('e5dtreepan-clipboard', ''); setStatus('已清空'); } catch (error) { toast(error.message); } });
$('#previous-page').addEventListener('click', () => { if (state.page > 1) { state.page--; state.backend ? loadFiles() : renderFiles(); } });
$('#next-page').addEventListener('click', () => { if (state.page < state.totalPages) { state.page++; state.backend ? loadFiles() : renderFiles(); } });
$('#file-list').addEventListener('click', async (event) => {
  const info = event.target.closest('[data-info]'); const download = event.target.closest('[data-download]'); const remove = event.target.closest('[data-delete]');
  const find = (id) => state.files.find((file) => String(file.id) === String(id));
  if (info) { const file = find(info.dataset.info); if (!file) return; $('#detail-name').textContent = file.name; $('#detail-size').textContent = formatSize(file.size); $('#detail-time').textContent = file.time || '未知'; $('#detail-state').textContent = file.status || '已归档'; $('#file-details').showModal(); }
  if (download) { const file = find(download.dataset.download); if (!file) return; if (state.backend) window.location.href = `${API}/files/${encodeURIComponent(file.id)}/download`; else toast(`正在准备下载：${file.name}`); }
  if (remove) { const file = find(remove.dataset.delete); if (!file || !confirm(`确定完全删除“${file.name}”吗？`)) return; try { if (state.backend) await request(`/files/${encodeURIComponent(file.id)}`, { method: 'DELETE' }); else { state.files = state.files.filter((item) => item !== file); persistDemoFiles(); } state.total = state.backend ? state.total - 1 : state.files.length; state.totalPages = Math.max(1, Math.ceil(state.total / state.pageSize)); if (state.page > state.totalPages) state.page = state.totalPages; state.backend ? await loadFiles() : renderFiles(); toast('档案已从工坊完全删除'); } catch (error) { toast(error.message); } }
});
$('#close-details').addEventListener('click', () => $('#file-details').close());
$('#file-details').addEventListener('click', (event) => { if (event.target === $('#file-details')) $('#file-details').close(); });
$('#file-input').addEventListener('change', (event) => { const files = [...event.target.files]; event.target.value = ''; handleFiles(files).catch((error) => toast(error.message || '装载失败')); });

/* ---------- 文件暂存：拖拽装载 ---------- */
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 与后端 maxUpload 保持一致
const DEMO_FILE_KEY = 'e5dtreepan-files';
const inFlightUploads = new Map();
const fileSignature = (file) => `${file.name}\u0000${file.size}\u0000${file.lastModified || 0}`;
let demoSeq = 0;
const newDemoId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `demo-${Date.now()}-${demoSeq++}`);
function persistDemoFiles() { try { localStorage.setItem(DEMO_FILE_KEY, JSON.stringify(state.files)); } catch (_) {} }
function validateFiles(files) {
  const accepted = []; let oversized = 0;
  files.forEach((file) => { if (file.size > MAX_UPLOAD_BYTES) oversized++; else accepted.push(file); });
  if (oversized) toast(oversized > 1 ? `已跳过 ${oversized} 个超过 2 GB 的文件` : '已跳过超过 2 GB 的文件');
  return accepted;
}
async function handleFiles(files) {
  const accepted = validateFiles(files);
  if (!accepted.length) return;
  if (!state.backend) {
    accepted.forEach((file) => state.files.unshift({ name: file.name, size: file.size, time: '刚刚', id: newDemoId() }));
    state.total = state.files.length; state.totalPages = Math.max(1, Math.ceil(state.total / state.pageSize));
    persistDemoFiles(); renderFiles(); toast('文件已装载（模板模式）'); return;
  }
  for (const file of accepted) {
    try { await uploadFile(file); }
    catch (error) { if (error.cancelled) toast(`已取消装载：${file.name}`); else toast(`${file.name}：${error.message}`); }
  }
  await loadFiles();
}
const filesPanel = $('#files-panel');
const filesDropzone = $('#files-dropzone');
const isFileDrag = (event) => Array.from((event.dataTransfer && event.dataTransfer.types) || []).includes('Files');
const filesTabActive = () => !$('#app-view').classList.contains('hidden') && filesPanel.classList.contains('active');
let dragDepth = 0; let dragHintShown = false;
function setDragActive(active) { filesPanel.classList.toggle('is-dragover', active); filesDropzone.setAttribute('aria-hidden', String(!active)); document.body.classList.toggle('dragging-files', active); }
function resetDrag() { dragDepth = 0; dragHintShown = false; setDragActive(false); }
// 必须在 drop 事件内同步取出文件：DataTransfer 在事件结束后可能失效
function collectDroppedFiles(dataTransfer) {
  const files = []; let folders = 0;
  const items = dataTransfer.items ? [...dataTransfer.items] : [];
  if (items.length) {
    items.forEach((item) => {
      if (item.kind !== 'file') return;
      let entry = null;
      try { entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null; } catch (_) {}
      const file = item.getAsFile ? item.getAsFile() : null;
      if (entry && entry.isDirectory) { folders++; return; }
      if (file) files.push(file);
    });
  } else files.push(...dataTransfer.files);
  return { files, folders };
}
function acceptDroppedFiles(dataTransfer) {
  const { files, folders } = collectDroppedFiles(dataTransfer);
  resetDrag();
  if (folders) toast(folders > 1 ? `已忽略 ${folders} 个文件夹，请拖入文件` : '暂不支持拖入文件夹，请直接拖入文件');
  if (files.length) handleFiles(files).catch((error) => toast(error.message || '装载失败'));
  else if (!folders) toast('未识别到可装载的文件');
}
// 云剪切板等其他页面拖入文件只阻止浏览器直接打开（避免丢失未保存内容），只有文件暂存页整页接收
const dragOutOfWindow = (event) => event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight;
document.addEventListener('dragenter', (event) => {
  if (!isFileDrag(event)) return;
  if (filesTabActive()) { event.preventDefault(); dragDepth++; setDragActive(true); return; }
  if ($('#app-view').classList.contains('hidden') || dragHintShown) return; // 登录页等只阻止浏览器打开文件
  dragHintShown = true; toast('把文件拖到「文件暂存」页才能装载');
});
document.addEventListener('dragover', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  const active = filesTabActive();
  if (event.dataTransfer) event.dataTransfer.dropEffect = active ? 'copy' : 'none';
  if (active) { dragDepth = Math.max(1, dragDepth); setDragActive(true); } // 复位后重新进入时恢复基准深度，避免子元素 dragleave 造成闪烁
});
document.addEventListener('dragleave', (event) => {
  if (!isFileDrag(event)) return;
  if (dragOutOfWindow(event)) return resetDrag();
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) setDragActive(false);
});
document.addEventListener('drop', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  if (filesTabActive()) return acceptDroppedFiles(event.dataTransfer);
  resetDrag();
  if (!$('#app-view').classList.contains('hidden')) toast('请先进入「文件暂存」页，再把文件拖入其中');
});
window.addEventListener('dragend', resetDrag);
window.addEventListener('blur', resetDrag);
// 拖拽中断（如按 Esc 或系统取消）可能不触发 dragleave，鼠标回到页面时兜底复位
window.addEventListener('mouseover', () => { if (document.body.classList.contains('dragging-files')) resetDrag(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) resetDrag(); });
const uploadKey = (file) => `e5dtreepan-upload-${file.name}-${file.size}-${file.lastModified}`;
function createUploadItem(file) {
  const el = document.createElement('div'); el.className = 'upload-item';
  el.innerHTML = `<div class="upload-head"><span class="upload-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><button type="button" class="icon-button" data-pause title="暂停">⏸</button><button type="button" class="icon-button" data-cancel title="取消">✕</button></div><div class="upload-bar"><span></span></div><div class="upload-info"><span data-status>等待中…</span><span data-percent>0%</span></div>`;
  $('#upload-manager').appendChild(el);
  const bar = el.querySelector('.upload-bar span'); const status = el.querySelector('[data-status]'); const percent = el.querySelector('[data-percent]'); const pauseBtn = el.querySelector('[data-pause]');
  const item = { el, file, paused: false, cancelled: false, uploadId: null, storageKey: null, resume: null, xhr: null, total: 0, baseBytes: 0, loadedBytes: 0,
    update() { const size = file.size || 1; const bytes = Math.min(size, this.baseBytes + this.loadedBytes); const pct = Math.round(bytes / size * 100); bar.style.width = `${pct}%`; percent.textContent = `${pct}%`; status.textContent = `装载中 ${formatSize(bytes)} / ${formatSize(size)}`; },
    setPaused() { el.classList.add('is-paused'); status.textContent = '已暂停'; pauseBtn.textContent = '▶'; pauseBtn.title = '继续'; },
    setResumed() { el.classList.remove('is-paused'); pauseBtn.textContent = '⏸'; pauseBtn.title = '暂停'; },
    fail(message) { el.classList.add('is-error'); status.textContent = message; percent.textContent = ''; pauseBtn.remove(); },
    finish() { bar.style.width = '100%'; percent.textContent = '100%'; status.textContent = '装载完成'; pauseBtn.remove(); el.querySelector('[data-cancel]').remove(); setTimeout(() => { el.remove(); }, 4000); },
    dismiss() { el.remove(); } };
  pauseBtn.addEventListener('click', () => {
    if (item.paused) { if (!item.file.slice) return; item.paused = false; item.setResumed(); if (item.resume) { const go = item.resume; item.resume = null; go(); } }
    else { item.paused = true; item.setPaused(); if (item.xhr) item.xhr.abort(); if (item.resume) { const go = item.resume; item.resume = null; go(); } }
  });
  el.querySelector('[data-cancel]').addEventListener('click', () => {
    item.cancelled = true; item.paused = false; if (item.xhr) item.xhr.abort();
    if (item.resume) { const go = item.resume; item.resume = null; go(); }
    item.dismiss(); if (item.storageKey) localStorage.removeItem(item.storageKey);
    if (item.uploadId) request(`/files/upload/${encodeURIComponent(item.uploadId)}`, { method: 'DELETE' }).catch(() => {});
  });
  return item;
}
function uploadChunkXHR(uploadId, index, chunk, item) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(); item.xhr = xhr;
    xhr.open('POST', `${API}/files/upload/chunk?upload_id=${encodeURIComponent(uploadId)}&chunk_index=${index}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.addEventListener('progress', (event) => { if (event.lengthComputable) { item.loadedBytes = event.loaded; item.update(); } });
    xhr.addEventListener('load', () => { if (xhr.status >= 200 && xhr.status < 300) resolve(); else { let message = `分块上传失败 (${xhr.status})`; try { message = JSON.parse(xhr.responseText).error || message; } catch (_) {} reject(new Error(message)); } });
    xhr.addEventListener('error', () => reject(new Error('网络连接中断')));
    xhr.addEventListener('abort', () => { const error = new Error('已暂停'); error.paused = true; reject(error); });
    xhr.send(chunk);
  });
}
async function runUpload(item, init, key) {
  const done = new Set(init.uploaded_chunks || []); const total = init.total_chunks;
  item.total = total; item.baseBytes = [...done].reduce((sum, i) => sum + Math.min(init.chunk_size, item.file.size - i * init.chunk_size), 0); item.loadedBytes = 0; item.update();
  for (let index = 0; index < total; index++) {
    if (item.cancelled) return;
    if (item.paused) await new Promise((resolve) => { item.resume = resolve; });
    if (item.cancelled) return;
    if (done.has(index)) continue;
    const file = item.file;
    const start = index * init.chunk_size; const chunk = file.slice(start, Math.min(file.size, start + init.chunk_size));
    item.baseBytes = start; item.loadedBytes = 0; item.update();
    try { await uploadChunkXHR(init.upload_id, index, chunk, item); }
    catch (error) {
      if (error.paused && item.paused && !item.cancelled) { index--; await new Promise((resolve) => { item.resume = resolve; }); continue; }
      throw error;
    } finally { item.xhr = null; }
    if (item.cancelled) return;
  }
  await request('/files/upload/complete', { ...jsonOptions('POST', { upload_id: init.upload_id }), headers: { 'Content-Type': 'application/json', 'X-File-Mime': item.file.type || 'application/octet-stream' } });
  localStorage.removeItem(key); item.finish(); toast(`已装载：${item.file.name}`);
}
async function uploadFile(file) {
  const signature = fileSignature(file);
  if (inFlightUploads.has(signature)) { toast(`「${file.name}」正在装载中，已跳过重复任务`); return; }
  const item = createUploadItem(file); const key = uploadKey(file); item.storageKey = key; const saved = localStorage.getItem(key);
  inFlightUploads.set(signature, item);
  try {
    const init = await request('/files/upload/init', jsonOptions('POST', { name: file.name, size: file.size, chunk_size: 4 * 1024 * 1024, upload_id: saved || undefined }));
    if (item.cancelled) return;
    item.uploadId = init.upload_id; localStorage.setItem(key, init.upload_id);
    await runUpload(item, init, key);
  } catch (error) {
    if (item.cancelled) { const cancelled = new Error('已取消'); cancelled.cancelled = true; throw cancelled; }
    item.fail(error.message || '装载失败'); throw error;
  } finally { inFlightUploads.delete(signature); }
}
async function resumePendingUploads() {
  const prefix = 'e5dtreepan-upload-';
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i); if (!key || !key.startsWith(prefix)) continue;
    const uploadId = localStorage.getItem(key); if (!uploadId) continue;
    const parts = key.slice(prefix.length).split('-'); parts.pop(); const size = Number(parts.pop()); const name = parts.join('-');
    const stub = { name, size, type: '' };
    const item = createUploadItem(stub); item.uploadId = uploadId; item.storageKey = key;
    try {
      const init = await request('/files/upload/init', jsonOptions('POST', { name, size, chunk_size: 4 * 1024 * 1024, upload_id: uploadId }));
      item.total = init.total_chunks;
      const done = new Set(init.uploaded_chunks || []);
      item.baseBytes = [...done].reduce((sum, idx) => sum + Math.min(init.chunk_size, size - idx * init.chunk_size), 0); item.update();
      item.paused = true; item.setPaused();
      item.el.querySelector('[data-status]').textContent = '已暂停（页面已刷新，点击 ▶ 重新选择文件继续）';
      item.el.querySelector('[data-pause]').addEventListener('click', () => {
        if (item.paused && !item.file.slice) {
          const input = document.createElement('input'); input.type = 'file';
          input.addEventListener('change', () => {
            const picked = input.files[0]; if (!picked) return;
            if (picked.name !== name || picked.size !== size) { toast('所选文件与待续传文件不一致'); return; }
            item.file = picked; item.paused = false; item.setResumed();
            if (item.resume) { const go = item.resume; item.resume = null; go(); }
          });
          input.click();
        }
      });
      (async () => { await runUpload(item, init, key); await loadFiles(); })().catch((error) => { if (!item.cancelled) item.fail(error.message || '装载失败'); });
    } catch (error) { item.fail(error.message || '恢复上传失败'); }
  }
}
$('#username-form').addEventListener('submit', async (event) => { event.preventDefault(); const name = $('#new-username').value.trim(); if (name.length < 3) return toast('工坊名称至少需要 3 个字符'); try { if (state.backend) { const data = await request('/user', jsonOptions('PUT', { username: name })); state.user = data.username; } else { state.user = name; localStorage.setItem('e5dtreepan-user', name); } $('#current-user').textContent = state.user; $('#identity-name').textContent = state.user; toast('工坊名称已更新'); } catch (error) { toast(error.message); } });
$('#password-form').addEventListener('submit', async (event) => { event.preventDefault(); const oldPassword = $('#old-password').value; const next = $('#new-password').value; if (!state.backend && oldPassword !== state.password) return $('#password-error').textContent = '当前访问密钥不正确。'; if (next.length < 6) return $('#password-error').textContent = '新访问密钥至少需要 6 个字符。'; if (next !== $('#confirm-password').value) return $('#password-error').textContent = '两次输入的新密钥不一致。'; try { if (state.backend) await request('/user/password', jsonOptions('PUT', { old_password: oldPassword, new_password: next })); else state.password = next; $('#password-error').textContent = ''; event.target.reset(); if (state.backend) showLogin(); toast('访问密钥已更换，请重新登录'); } catch (error) { $('#password-error').textContent = error.message; } });

(async () => { try { const me = await request('/me'); state.backend = true; state.user = me.username; const clipboard = await request('/clipboard'); state.clipboard = clipboard.content || ''; showApp(); await loadFiles(); resumePendingUploads(); } catch (error) { if (error.status === 401) { state.backend = true; showLogin(); } else showDemo(); } })();
