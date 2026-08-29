const state = {
  user: localStorage.getItem('e5dtreepan-user') || '',
  clipboard: localStorage.getItem('e5dtreepan-clipboard') || '',
  files: JSON.parse(localStorage.getItem('e5dtreepan-files') || 'null') || [
    { name: '工程图纸_蒸汽阀门.pdf', size: 2480000, time: '今天 14:32' },
    { name: 'workshop-notes.txt', size: 18400, time: '今天 11:08' },
    { name: '季度库存清单.xlsx', size: 685000, time: '昨天 19:46' },
    { name: 'brass-gear-blueprint.dwg', size: 12400000, time: '06月18日 16:21' },
    { name: 'archive-photo-1897.jpg', size: 3920000, time: '06月16日 09:12' },
    { name: '锅炉维护记录.docx', size: 920000, time: '06月15日 21:03' },
    { name: '音讯记录_车间.mp3', size: 18700000, time: '06月12日 10:27' },
    { name: '工具校准数据.csv', size: 54000, time: '06月09日 08:51' }
  ],
  page: 1,
  pageSize: 20,
  password: 'admin'
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const formatSize = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1073741824 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1073741824).toFixed(2)} GB`;
const saveFiles = () => localStorage.setItem('e5dtreepan-files', JSON.stringify(state.files));
const toast = (message) => { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(window.toastTimer); window.toastTimer = setTimeout(() => el.classList.remove('show'), 2600); };

function showApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#current-user').textContent = state.user || 'admin';
  $('#identity-name').textContent = state.user || 'admin';
  $('#new-username').value = state.user || 'admin';
  $('#clipboard-text').value = state.clipboard;
  updateCharCount();
  renderFiles();
}
function showLogin() { $('#app-view').classList.add('hidden'); $('#login-view').classList.remove('hidden'); }
function updateCharCount() { $('#char-count').textContent = `${$('#clipboard-text').value.length.toLocaleString()} / 1,000,000`; }
function setStatus(message) { $('#clipboard-status').textContent = message; setTimeout(() => { $('#clipboard-status').textContent = ''; }, 2500); }
function activateTab(tab) {
  $$('.nav-tab').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab));
  $$('.tab-panel').forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === tab));
  const metadata = { clipboard: ['云剪切板', 'A-01'], files: ['文件暂存库', 'B-02'], user: ['用户管理', 'C-03'] }[tab];
  location.hash = tab;
}
function renderFiles() {
  const list = $('#file-list');
  const start = (state.page - 1) * state.pageSize;
  const items = state.files.slice(start, start + state.pageSize);
  list.innerHTML = items.length ? items.map((file, index) => `<div class="file-row" role="row"><span class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><span class="file-size">${formatSize(file.size)}</span><span class="file-time">${file.time}</span><span class="file-state">已归档</span><span class="file-actions"><button data-info="${start + index}" aria-label="查看详情">i</button><button data-download="${start + index}">下载</button><button data-delete="${start + index}">删除</button></span></div>`).join('') : '<div class="file-row"><span class="file-name">暂无资料档案</span></div>';
  const totalPages = Math.max(1, Math.ceil(state.files.length / state.pageSize));
  $('#file-total').textContent = `${state.files.length} 件`; $('#page-label').textContent = `第 ${state.page} / ${totalPages} 页`;
  $('#previous-page').disabled = state.page <= 1; $('#next-page').disabled = state.page >= totalPages;
}
function escapeHtml(value) { return value.replace(/[&<>'"]/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char])); }

$('#login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const username = $('#login-username').value.trim(); const password = $('#login-password').value;
  if (username === 'admin' && password === state.password || username === state.user && password === state.password) { state.user = username; localStorage.setItem('e5dtreepan-user', username); $('#login-error').textContent = ''; showApp(); }
  else $('#login-error').textContent = '身份或访问密钥不正确，请重新校验。';
});
$('#logout-button').addEventListener('click', () => { state.user = ''; localStorage.removeItem('e5dtreepan-user'); showLogin(); toast('连接已安全关闭'); });
$$('.nav-tab').forEach((button) => button.addEventListener('click', () => activateTab(button.dataset.tab)));
$('#clipboard-text').addEventListener('input', updateCharCount);
$('#save-clipboard').addEventListener('click', () => { state.clipboard = $('#clipboard-text').value; localStorage.setItem('e5dtreepan-clipboard', state.clipboard); $('#last-sync').textContent = '刚刚'; setStatus('记录已保存'); toast('云剪切板已同步'); });
$('#copy-clipboard').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#clipboard-text').value); setStatus('已复制到系统剪贴板'); toast('全部内容已复制'); } catch { $('#clipboard-text').select(); document.execCommand('copy'); setStatus('已复制，请检查剪贴板'); } });
$('#clear-clipboard').addEventListener('click', () => { if (confirm('确定清空当前云剪切板内容吗？')) { $('#clipboard-text').value = ''; updateCharCount(); state.clipboard = ''; localStorage.setItem('e5dtreepan-clipboard', ''); setStatus('已清空'); toast('记录已清空'); } });
$('#previous-page').addEventListener('click', () => { if (state.page > 1) { state.page--; renderFiles(); } });
$('#next-page').addEventListener('click', () => { if (state.page < Math.ceil(state.files.length / state.pageSize)) { state.page++; renderFiles(); } });
$('#file-list').addEventListener('click', (event) => {
  const download = event.target.closest('[data-download]'); const info = event.target.closest('[data-info]'); const remove = event.target.closest('[data-delete]');
  if (download) toast(`正在准备下载：${state.files[download.dataset.download].name}`);
  if (info) {
    const file = state.files[info.dataset.info];
    $('#detail-name').textContent = file.name;
    $('#detail-size').textContent = formatSize(file.size);
    $('#detail-time').textContent = file.time;
    $('#file-details').showModal();
  }
  if (remove) { const file = state.files[remove.dataset.delete]; if (confirm(`确定完全删除“${file.name}”吗？`)) { state.files.splice(remove.dataset.delete, 1); saveFiles(); renderFiles(); toast('档案已从工坊完全删除'); } }
});
$('#close-details').addEventListener('click', () => $('#file-details').close());
$('#file-details').addEventListener('click', (event) => { if (event.target === $('#file-details')) $('#file-details').close(); });
$('#file-input').addEventListener('change', (event) => {
  [...event.target.files].forEach((file) => { state.files.unshift({ name: file.name, size: file.size, time: '刚刚' }); });
  saveFiles(); state.page = 1; renderFiles(); event.target.value = ''; toast('文件已装载（模板模式）');
});
$('#username-form').addEventListener('submit', (event) => { event.preventDefault(); const name = $('#new-username').value.trim(); if (name.length < 3) return toast('工坊名称至少需要 3 个字符'); state.user = name; localStorage.setItem('e5dtreepan-user', name); $('#current-user').textContent = name; $('#identity-name').textContent = name; toast('工坊名称已更新'); });
$('#password-form').addEventListener('submit', (event) => { event.preventDefault(); const oldPassword = $('#old-password').value; const next = $('#new-password').value; if (oldPassword !== state.password) return $('#password-error').textContent = '当前访问密钥不正确。'; if (next.length < 6) return $('#password-error').textContent = '新访问密钥至少需要 6 个字符。'; if (next !== $('#confirm-password').value) return $('#password-error').textContent = '两次输入的新密钥不一致。'; state.password = next; $('#password-error').textContent = ''; event.target.reset(); toast('访问密钥已更换，请牢记新密钥'); });


if (state.user) showApp(); else showLogin();
if (location.hash && ['clipboard','files','user'].includes(location.hash.slice(1)) && state.user) activateTab(location.hash.slice(1));
