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
const setStatus = (message) => { $('#clipboard-status').textContent = message; setTimeout(() => { $('#clipboard-status').textContent = ''; }, 2500); };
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
function activateTab(tab) { $$('.nav-tab').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab)); $$('.tab-panel').forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === tab)); location.hash = tab; if (tab === 'files' && state.backend) loadFiles(); }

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
$('#save-clipboard').addEventListener('click', async () => { const content = $('#clipboard-text').value; if (state.backend) { try { await request('/clipboard', jsonOptions('PUT', { content })); state.clipboard = content; setStatus('记录已保存'); toast('云剪切板已同步'); } catch (error) { toast(error.message); } } else { state.clipboard = content; localStorage.setItem('e5dtreepan-clipboard', content); setStatus('记录已保存'); toast('云剪切板已同步'); } });
$('#copy-clipboard').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#clipboard-text').value); setStatus('已复制到系统剪贴板'); toast('全部内容已复制'); } catch (_) { $('#clipboard-text').select(); document.execCommand('copy'); setStatus('已复制，请检查剪贴板'); } });
$('#clear-clipboard').addEventListener('click', async () => { if (!confirm('确定清空当前云剪切板内容吗？')) return; try { if (state.backend) await request('/clipboard', { method: 'DELETE' }); state.clipboard = ''; $('#clipboard-text').value = ''; updateCharCount(); if (!state.backend) localStorage.setItem('e5dtreepan-clipboard', ''); setStatus('已清空'); toast('记录已清空'); } catch (error) { toast(error.message); } });
$('#previous-page').addEventListener('click', () => { if (state.page > 1) { state.page--; state.backend ? loadFiles() : renderFiles(); } });
$('#next-page').addEventListener('click', () => { if (state.page < state.totalPages) { state.page++; state.backend ? loadFiles() : renderFiles(); } });
$('#file-list').addEventListener('click', async (event) => {
  const info = event.target.closest('[data-info]'); const download = event.target.closest('[data-download]'); const remove = event.target.closest('[data-delete]');
  const find = (id) => state.files.find((file) => String(file.id) === String(id));
  if (info) { const file = find(info.dataset.info); if (!file) return; $('#detail-name').textContent = file.name; $('#detail-size').textContent = formatSize(file.size); $('#detail-time').textContent = file.time || '未知'; $('#detail-state').textContent = file.status || '已归档'; $('#file-details').showModal(); }
  if (download) { const file = find(download.dataset.download); if (!file) return; if (state.backend) window.location.href = `${API}/files/${encodeURIComponent(file.id)}/download`; else toast(`正在准备下载：${file.name}`); }
  if (remove) { const file = find(remove.dataset.delete); if (!file || !confirm(`确定完全删除“${file.name}”吗？`)) return; try { if (state.backend) await request(`/files/${encodeURIComponent(file.id)}`, { method: 'DELETE' }); else { state.files = state.files.filter((item) => item !== file); localStorage.setItem('e5dtreepan-files', JSON.stringify(state.files)); } state.total = state.backend ? state.total - 1 : state.files.length; state.totalPages = Math.max(1, Math.ceil(state.total / state.pageSize)); if (state.page > state.totalPages) state.page = state.totalPages; state.backend ? await loadFiles() : renderFiles(); toast('档案已从工坊完全删除'); } catch (error) { toast(error.message); } }
});
$('#close-details').addEventListener('click', () => $('#file-details').close());
$('#file-details').addEventListener('click', (event) => { if (event.target === $('#file-details')) $('#file-details').close(); });
$('#file-input').addEventListener('change', async (event) => {
  const files = [...event.target.files]; event.target.value = ''; if (!files.length) return;
  if (!state.backend) { files.forEach((file) => state.files.unshift({ name: file.name, size: file.size, time: '刚刚', id: Date.now() })); state.total = state.files.length; state.totalPages = Math.max(1, Math.ceil(state.total / state.pageSize)); localStorage.setItem('e5dtreepan-files', JSON.stringify(state.files)); renderFiles(); toast('文件已装载（模板模式）'); return; }
  for (const file of files) { try { await uploadFile(file); } catch (error) { if (error.cancelled) toast(`已取消装载：${file.name}`); else toast(`${file.name}：${error.message}`); } }
  await loadFiles();
});
const uploadKey = (file) => `e5dtreepan-upload-${file.name}-${file.size}-${file.lastModified}`;
function createUploadItem(file) {
  const el = document.createElement('div'); el.className = 'upload-item';
  el.innerHTML = `<div class="upload-head"><span class="upload-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><button type="button" class="icon-button" data-pause title="暂停">⏸</button><button type="button" class="icon-button" data-cancel title="取消">✕</button></div><div class="upload-bar"><span></span></div><div class="upload-info"><span data-status>等待中…</span><span data-percent>0%</span></div>`;
  $('#upload-manager').appendChild(el);
  const bar = el.querySelector('.upload-bar span'); const status = el.querySelector('[data-status]'); const percent = el.querySelector('[data-percent]'); const pauseBtn = el.querySelector('[data-pause]');
  const item = { el, paused: false, cancelled: false, uploadId: null, resume: null,
    update(done, total) { const pct = total ? Math.round(done / total * 100) : 0; bar.style.width = `${pct}%`; percent.textContent = `${pct}%`; status.textContent = `装载中 ${done} / ${total} 分块`; },
    setPaused() { el.classList.add('is-paused'); status.textContent = '已暂停'; pauseBtn.textContent = '▶'; pauseBtn.title = '继续'; },
    setResumed() { el.classList.remove('is-paused'); pauseBtn.textContent = '⏸'; pauseBtn.title = '暂停'; },
    fail(message) { el.classList.add('is-error'); status.textContent = message; percent.textContent = ''; pauseBtn.remove(); el.querySelector('[data-cancel]').textContent = '✕'; },
    finish() { bar.style.width = '100%'; percent.textContent = '100%'; status.textContent = '装载完成'; pauseBtn.remove(); el.querySelector('[data-cancel]').remove(); setTimeout(() => { el.remove(); }, 4000); },
    dismiss() { el.remove(); } };
  pauseBtn.addEventListener('click', () => { if (item.paused) { item.paused = false; item.setResumed(); if (item.resume) { const go = item.resume; item.resume = null; go(); } } else { item.paused = true; item.setPaused(); } });
  el.querySelector('[data-cancel]').addEventListener('click', () => { item.cancelled = true; item.paused = false; if (item.resume) { const go = item.resume; item.resume = null; go(); } item.dismiss(); if (item.uploadId) request(`/files/upload/${encodeURIComponent(item.uploadId)}`, { method: 'DELETE' }).catch(() => {}); localStorage.removeItem(uploadKey(file)); });
  return item;
}
async function uploadFile(file) {
  const item = createUploadItem(file); const key = uploadKey(file); const saved = localStorage.getItem(key);
  try {
    const init = await request('/files/upload/init', jsonOptions('POST', { name: file.name, size: file.size, chunk_size: 4 * 1024 * 1024, upload_id: saved || undefined }));
    if (item.cancelled) return;
    item.uploadId = init.upload_id; localStorage.setItem(key, init.upload_id);
    const done = new Set(init.uploaded_chunks || []); const total = init.total_chunks; item.update(done.size, total);
    for (let index = 0; index < total; index++) {
      if (item.cancelled) return;
      if (item.paused) await new Promise((resolve) => { item.resume = resolve; });
      if (item.cancelled) return;
      if (done.has(index)) { item.update(index + 1, total); continue; }
      const start = index * init.chunk_size; const chunk = file.slice(start, Math.min(file.size, start + init.chunk_size));
      await request(`/files/upload/chunk?upload_id=${encodeURIComponent(init.upload_id)}&chunk_index=${index}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: chunk });
      item.update(index + 1, total);
    }
    if (item.cancelled) return;
    await request('/files/upload/complete', { ...jsonOptions('POST', { upload_id: init.upload_id }), headers: { 'Content-Type': 'application/json', 'X-File-Mime': file.type || 'application/octet-stream' } });
    localStorage.removeItem(key); item.finish(); toast(`已装载：${file.name}`);
  } catch (error) {
    if (item.cancelled) { const cancelled = new Error('已取消'); cancelled.cancelled = true; throw cancelled; }
    item.fail(error.message || '装载失败'); throw error;
  }
}
$('#username-form').addEventListener('submit', async (event) => { event.preventDefault(); const name = $('#new-username').value.trim(); if (name.length < 3) return toast('工坊名称至少需要 3 个字符'); try { if (state.backend) { const data = await request('/user', jsonOptions('PUT', { username: name })); state.user = data.username; } else { state.user = name; localStorage.setItem('e5dtreepan-user', name); } $('#current-user').textContent = state.user; $('#identity-name').textContent = state.user; toast('工坊名称已更新'); } catch (error) { toast(error.message); } });
$('#password-form').addEventListener('submit', async (event) => { event.preventDefault(); const oldPassword = $('#old-password').value; const next = $('#new-password').value; if (!state.backend && oldPassword !== state.password) return $('#password-error').textContent = '当前访问密钥不正确。'; if (next.length < 6) return $('#password-error').textContent = '新访问密钥至少需要 6 个字符。'; if (next !== $('#confirm-password').value) return $('#password-error').textContent = '两次输入的新密钥不一致。'; try { if (state.backend) await request('/user/password', jsonOptions('PUT', { old_password: oldPassword, new_password: next })); else state.password = next; $('#password-error').textContent = ''; event.target.reset(); if (state.backend) showLogin(); toast('访问密钥已更换，请重新登录'); } catch (error) { $('#password-error').textContent = error.message; } });

(async () => { try { const me = await request('/me'); state.backend = true; state.user = me.username; const clipboard = await request('/clipboard'); state.clipboard = clipboard.content || ''; showApp(); await loadFiles(); } catch (error) { if (error.status === 401) { state.backend = true; showLogin(); } else showDemo(); } })();
