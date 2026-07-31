const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const storage = {
  get: (key, fallback = '') => localStorage.getItem(key) ?? fallback,
  set: (key, value) => localStorage.setItem(key, value),
};
const state = { data: null, selectedProduct: null, uploadTimer: null };

function makeToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
if (!storage.get('bargain_browser_token')) storage.set('bargain_browser_token', makeToken());
if (!storage.get('bargain_display_name')) storage.set('bargain_display_name', '砍价玩家');

async function api(action, options = {}) {
  const url = action.startsWith('http') ? action : `/api/?action=${action}`;
  const headers = new Headers(options.headers || {});
  headers.set('X-Browser-Token', storage.get('bargain_browser_token'));
  headers.set('X-Display-Name', encodeURIComponent(storage.get('bargain_display_name')));
  headers.set('X-Disclaimer-Accepted', storage.get('bargain_disclaimer') === 'accepted' ? '1' : '0');
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...options, headers });
  let result;
  try { result = await response.json(); } catch { result = { ok: false, error: '服务器返回了无法识别的内容。' }; }
  if (!response.ok || !result.ok) throw new Error(result.error || '请求失败，请稍后重试。');
  return result;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}
const money = value => Number(value).toFixed(2).replace(/\.00$/, '');
const fmtDate = value => new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z')));

function toast(message, type = '') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  $('#toastRegion').append(node);
  setTimeout(() => node.remove(), 3600);
}
function showModal(id) { $('#' + id).classList.remove('hidden'); }
function hideModal(id) { $('#' + id).classList.add('hidden'); }

function showPage(name) {
  const valid = ['home', 'market', 'achievements', 'seller'];
  if (!valid.includes(name)) name = 'home';
  $$('.page').forEach(page => page.classList.toggle('active', page.dataset.pageView === name));
  $$('.nav-link').forEach(link => link.classList.toggle('active', link.dataset.page === name));
  history.replaceState(null, '', name === 'home' ? '#home' : `#${name}`);
  $('#app').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function bootstrap() {
  try {
    const result = await api('bootstrap');
    state.data = result.data;
    $('#profileName').textContent = state.data.user.display_name;
    storage.set('bargain_display_name', state.data.user.display_name);
    renderAll();
  } catch (error) { toast(error.message, 'bad'); }
}

function renderAll() {
  renderProducts();
  renderAchievements();
  renderSeller();
}

function productButton(product, mini = false) {
  if (Number(product.is_mine)) return `<button class="btn" disabled>我的商品</button>`;
  if (product.my_status === 'success') return `<button class="btn" disabled>砍价成功</button>`;
  if (product.my_status === 'failed') return `<button class="btn" disabled>机会已用完</button>`;
  return `<button class="btn btn-red" data-bargain-id="${product.id}">${product.my_status === 'active' ? '继续砍价' : (mini ? '去砍价' : '去砍价')}</button>`;
}

function renderProducts() {
  const products = state.data?.products || [];
  $('#homeProducts').innerHTML = products.slice(0, 5).map(p => `<article class="mini-product"><img src="${escapeHtml(p.image_path)}" alt="${escapeHtml(p.name)}"><h3>${escapeHtml(p.name)}</h3><p>原价：¥${money(p.original_price)} <small>（虚拟）</small></p>${productButton(p, true)}</article>`).join('') || `<div class="empty-state"><span>🛍️</span><h3>等待第一件虚拟商品</h3><p>去卖家中心发布吧。</p></div>`;
  $('#marketList').innerHTML = products.map(p => `<article class="market-item" data-product-id="${p.id}"><img src="${escapeHtml(p.image_path)}" alt="${escapeHtml(p.name)}"><div class="item-copy"><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.description)}</p><small>发布者：${escapeHtml(p.seller_name)}</small></div><div class="item-metric"><span>原价（虚拟）</span><strong>¥${money(p.original_price)}</strong></div><div class="item-metric"><span>浏览 / 留言</span><b>◉ ${p.views} · ♧ ${p.comment_count}</b></div>${productButton(p)}</article>`).join('');
  $('#emptyMarket').classList.toggle('hidden', products.length > 0);
  attachProductButtons();
}

function attachProductButtons() {
  $$('[data-bargain-id]').forEach(btn => btn.onclick = () => openProduct(Number(btn.dataset.bargainId)));
}

async function openProduct(id) {
  showPage('market');
  try {
    const result = await api(`product&id=${id}`);
    state.selectedProduct = result.data;
    $$('.market-item').forEach(row => row.classList.toggle('selected', Number(row.dataset.productId) === id));
    renderBargainPanel();
  } catch (error) { toast(error.message, 'bad'); }
}

function renderBargainPanel() {
  const { product, comments } = state.selectedProduct;
  const attempts = Number(product.my_attempts || 0);
  const terminal = ['success', 'failed'].includes(product.my_status);
  const own = Number(product.is_mine) === 1;
  $('#bargainPanel').innerHTML = `<div class="selected-product"><img src="${escapeHtml(product.image_path)}" alt="${escapeHtml(product.name)}"><div><h2>${escapeHtml(product.name)}</h2><p>原价 ¥${money(product.original_price)}（虚拟） · 浏览 ${product.views}</p></div></div>
    <div class="rule-box"><b>砍价提醒：</b>一共有三次出价机会，出价要一次比一次高。当出价等于优惠价，或高于优惠价且差值在 5 元以内，即为砍价成功。同一商品无法重复砍价。快来参与砍价，解锁你的专属称号吧！</div>
    <div class="attempt-head"><h3>${terminal ? (product.my_status === 'success' ? '本商品砍价成功' : '本商品砍价结束') : `第 ${attempts + 1} / 3 次出价`}</h3><div class="step-dots">${[1,2,3].map(n => `<i class="${n <= attempts ? 'done' : ''}"></i>`).join('')}</div></div>
    ${own ? '<div class="seller-note"><span>i</span><p>不能对自己发布的商品砍价，但可以查看留言。</p></div>' : terminal ? `<div class="seller-note"><span>i</span><p>同一商品无法重复砍价，请去市场选择其他商品。</p></div>` : `<form id="offerForm" class="offer-form"><div class="money-input">¥<input name="offer" type="number" min="0.01" max="${product.original_price}" step="0.01" required placeholder="输入本次出价" value=""></div><button class="btn btn-red">确认出价</button></form><p class="offer-hint">${attempts ? `上一次出价 ¥${money(product.my_last_offer)}，本次必须更高。` : '第一次出价也可能触发“独具慧眼”彩蛋。'}</p>`}
    <div class="bargain-message"><h3>给商品留言</h3><form id="commentForm"><textarea name="content" maxlength="200" required placeholder="温柔发言，快乐砍价～"></textarea><div class="message-actions"><button class="btn btn-primary">发布留言</button></div></form><div class="comment-list">${comments.map(c => `<div class="comment"><span class="comment-avatar">${escapeHtml(c.display_name).slice(0,1)}</span><div><p><b>${escapeHtml(c.display_name)}</b>　<small>${fmtDate(c.created_at)}</small></p><p>${escapeHtml(c.content)}</p></div></div>`).join('') || '<p class="offer-hint">还没有留言，来温柔地说第一句话吧。</p>'}</div></div>`;
  if ($('#offerForm')) $('#offerForm').onsubmit = submitOffer;
  $('#commentForm').onsubmit = submitComment;
}

async function submitOffer(event) {
  event.preventDefault();
  const button = $('button', event.currentTarget);
  button.disabled = true;
  try {
    const result = await api('bargain', { method: 'POST', body: JSON.stringify({ product_id: state.selectedProduct.product.id, offer: new FormData(event.currentTarget).get('offer') }) });
    const data = result.data;
    if (data.special) toast(data.special, 'good');
    if (data.status === 'success' || data.status === 'failed') {
      const failed = data.status === 'failed';
      $('#resultModal').classList.toggle('failed', failed);
      $('.result-card').classList.toggle('failed', failed);
      $('#resultIcon').textContent = failed ? '×' : '✓';
      $('#resultTitle').textContent = failed ? '砍价失败' : '砍价成功';
      $('#resultMessage').textContent = data.message;
      showModal('resultModal');
      if (data.achievement) setTimeout(() => showAchievement(data.achievement), 700);
    } else toast(data.message);
    await bootstrap();
    await openProduct(state.selectedProduct.product.id);
  } catch (error) { toast(error.message, 'bad'); }
  finally { button.disabled = false; }
}

async function submitComment(event) {
  event.preventDefault();
  const content = new FormData(event.currentTarget).get('content');
  try {
    await api('comment', { method: 'POST', body: JSON.stringify({ product_id: state.selectedProduct.product.id, content }) });
    toast('留言发布成功。', 'good');
    await openProduct(state.selectedProduct.product.id);
  } catch (error) { toast(error.message, 'bad'); }
}

const milestones = [
  { count: 3, title: '砍价新兵' }, { count: 7, title: '砍价先锋' }, { count: 12, title: '砍价干将' }, { count: 18, title: '砍价猛将' }, { count: 25, title: '砍价战将' }
];
function renderAchievements() {
  const stats = state.data?.buyerStats || { success: 0, failed: 0 };
  $('#successCount').textContent = stats.success;
  $('#failedCount').textContent = stats.failed;
  $('#currentTitle').textContent = state.data.achievement?.title || '尚未解锁';
  const next = milestones.find(m => stats.success < m.count);
  $('#nextAchievement').textContent = next ? `再成功 ${next.count - stats.success} 次解锁“${next.title}”` : '全部称号已解锁，真正的砍价战将！';
  $('#milestoneList').innerHTML = milestones.map(m => `<article class="milestone ${stats.success >= m.count ? 'unlocked' : ''}"><div class="milestone-icon">${stats.success >= m.count ? '♛' : '🔒'}</div><h3>${m.title}</h3><p>成功 ${m.count} 次</p></article>`).join('');
  $('#buyerHistory').innerHTML = (state.data?.history || []).map(h => `<article class="history-item"><img src="${escapeHtml(h.image_path)}" alt=""><div><h3>${escapeHtml(h.name)}</h3><p>${h.attempts} 次出价 · 最后 ¥${money(h.last_offer)}</p></div><span class="status ${h.status}">${h.status === 'success' ? '成功' : '失败'}</span></article>`).join('') || '<div class="empty-state"><span>🎯</span><h3>还没有完整的砍价记录</h3><p>去商品市场试试手气。</p></div>';
  $('#sellerSummary').innerHTML = sellerRows(state.data?.sellerProducts || [], false);
}

function sellerRows(products, editable = true) {
  if (!products.length) return '<div class="empty-state"><span>🏪</span><h3>还没有发布商品</h3><p>发布后即可查看浏览量与砍价结果。</p></div>';
  const header = `<div class="seller-row header"><span>商品信息</span><span>浏览量</span><span>砍价成功</span><span>砍价失败</span><span>${editable ? '优惠 / 成本' : '原价'}</span><span>${editable ? '操作' : '发布情况'}</span></div>`;
  return header + products.map(p => `<article class="seller-row"><div class="seller-product"><img src="${escapeHtml(p.image_path)}" alt=""><div><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.description)}</p></div></div><strong>${p.views}</strong><strong style="color:var(--green)">${p.success_count || 0}</strong><strong style="color:var(--danger)">${p.failed_count || 0}</strong><span class="private-price">${editable ? `¥${money(p.target_price)} / ¥${money(p.cost_price)}` : `¥${money(p.original_price)}`}</span>${editable ? `<div class="table-actions"><button data-edit-product="${p.id}">编辑</button><button class="delete" data-delete-product="${p.id}">删除</button></div>` : '<span class="status success">展示中</span>'}</article>`).join('');
}

function renderSeller() {
  $('#sellerProducts').innerHTML = sellerRows(state.data?.sellerProducts || [], true);
  $$('[data-edit-product]').forEach(btn => btn.onclick = () => openProductForm(Number(btn.dataset.editProduct)));
  $$('[data-delete-product]').forEach(btn => btn.onclick = () => deleteProduct(Number(btn.dataset.deleteProduct)));
}

function openProductForm(id = 0) {
  $('#productForm').reset();
  $('#productId').value = '';
  $('#uploadPrompt').textContent = '＋ 选择本人原创或已授权图片';
  $('#productImage').required = !id;
  $('#productModalTitle').textContent = id ? '编辑模拟商品' : '发布模拟商品';
  $('.product-form .btn-red').textContent = id ? '保存修改' : '发布商品';
  if (id) {
    const p = state.data.sellerProducts.find(item => Number(item.id) === id);
    if (!p) return;
    $('#productId').value = p.id; $('#productName').value = p.name; $('#productDescription').value = p.description;
    $('#originalPrice').value = p.original_price; $('#targetPrice').value = p.target_price; $('#costPrice').value = p.cost_price;
    $('#uploadPrompt').textContent = '当前图片已保留，点击可更换';
  }
  showModal('productModal');
}

async function optimizeProductImage(file) {
  if (!file || file.size <= 900 * 1024) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let quality = .82, blob;
  do {
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    quality -= .1;
  } while (blob?.size > 900 * 1024 && quality >= .42);
  if (!blob || blob.size > 1024 * 1024) throw new Error('图片压缩后仍超过 1MB，请选择尺寸更小的图片。');
  return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'product'}.webp`, { type: 'image/webp' });
}

async function saveProduct(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const original = Number($('#originalPrice').value), target = Number($('#targetPrice').value), cost = Number($('#costPrice').value);
  if (!(original > target && target > cost)) return toast('价格必须满足：原价 > 优惠价 > 成本价。', 'bad');
  const button = $('.btn-red', form); button.disabled = true;
  try {
    const body = new FormData(form), file = body.get('image');
    if (file instanceof File && file.size) body.set('image', await optimizeProductImage(file));
    const result = await api('save-product', { method: 'POST', body });
    hideModal('productModal'); toast(result.message, 'good'); await bootstrap(); showPage('seller');
  } catch (error) { toast(error.message, 'bad'); }
  finally { button.disabled = false; }
}

function confirmDelete() {
  showModal('confirmModal');
  return new Promise(resolve => {
    $$('[data-confirm]').forEach(button => button.onclick = () => { hideModal('confirmModal'); resolve(button.dataset.confirm === 'yes'); });
  });
}
async function deleteProduct(id) {
  if (!await confirmDelete()) return;
  try { const result = await api('delete-product', { method: 'POST', body: JSON.stringify({ id }) }); toast(result.message, 'good'); await bootstrap(); }
  catch (error) { toast(error.message, 'bad'); }
}

function showUploadNotice() {
  clearInterval(state.uploadTimer);
  $('#uploadNoticeCheck').checked = false; $('#uploadNoticeCheck').disabled = true; $('#acceptUploadNotice').disabled = true;
  let seconds = 10; $('#uploadCountdown').textContent = `（${seconds} 秒）`; showModal('uploadNoticeModal');
  state.uploadTimer = setInterval(() => {
    seconds -= 1; $('#uploadCountdown').textContent = seconds > 0 ? `（${seconds} 秒）` : '（可以勾选）';
    if (seconds <= 0) { clearInterval(state.uploadTimer); $('#uploadNoticeCheck').disabled = false; }
  }, 1000);
}

function showResultAchievement(achievement) {
  $('#achievementTitle').textContent = achievement.title;
  $('#achievementGesture').textContent = achievement.gesture || '';
  showModal('achievementModal');
  fireworks(achievement.fireworks);
}
const showAchievement = showResultAchievement;

function fireworks(bursts = 1) {
  const canvas = $('#fireworksCanvas'), ctx = canvas.getContext('2d');
  canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio; ctx.scale(devicePixelRatio, devicePixelRatio);
  const particles = [], colors = ['#ff655a','#ffd86a','#5b9dff','#71d6c0','#ffffff'];
  for (let b = 0; b < bursts; b++) setTimeout(() => {
    const x = innerWidth * (.18 + Math.random() * .64), y = innerHeight * (.18 + Math.random() * .35);
    for (let i = 0; i < 70; i++) { const a = Math.PI * 2 * i / 70, speed = 2.2 + Math.random() * 4; particles.push({ x, y, vx: Math.cos(a)*speed, vy: Math.sin(a)*speed, life: 75, color: colors[i%colors.length] }); }
  }, b * 420);
  let frame = 0; (function draw(){ ctx.clearRect(0,0,innerWidth,innerHeight); particles.forEach(p => { p.x += p.vx; p.y += p.vy; p.vy += .055; p.vx *= .99; p.life--; ctx.globalAlpha = Math.max(0,p.life/75); ctx.fillStyle=p.color; ctx.beginPath(); ctx.arc(p.x,p.y,2.6,0,Math.PI*2); ctx.fill(); }); ctx.globalAlpha=1; frame++; if(frame<220) requestAnimationFrame(draw); else ctx.clearRect(0,0,innerWidth,innerHeight); })();
}

function initEvents() {
  $$('[data-page]').forEach(button => button.addEventListener('click', () => showPage(button.dataset.page)));
  $$('[data-close]').forEach(button => button.addEventListener('click', () => hideModal(button.dataset.close)));
  $('#disclaimerCheck').addEventListener('change', e => $('#enterBtn').disabled = !e.target.checked);
  $('#enterBtn').addEventListener('click', async () => { storage.set('bargain_disclaimer', 'accepted'); $('#disclaimerGate').classList.add('hidden'); await bootstrap(); if (storage.get('bargain_display_name') === '砍价玩家') showModal('profileModal'); });
  $('#profileBtn').onclick = () => { $('#displayNameInput').value = storage.get('bargain_display_name'); showModal('profileModal'); };
  $('#profileForm').onsubmit = async event => { event.preventDefault(); const name = $('#displayNameInput').value.trim(); if (!name) return; storage.set('bargain_display_name', name); try { await api('profile', { method: 'POST', body: JSON.stringify({ display_name: name }) }); hideModal('profileModal'); await bootstrap(); toast('昵称已保存。', 'good'); } catch (error) { toast(error.message, 'bad'); } };
  $('#createProductBtn').onclick = () => openProductForm();
  $('#productForm').onsubmit = saveProduct;
  $('#productImage').addEventListener('click', event => { if (storage.get('bargain_upload_notice') !== 'accepted') { event.preventDefault(); showUploadNotice(); } });
  $('#productImage').addEventListener('change', event => { const file = event.target.files[0]; if (file) $('#uploadPrompt').textContent = file.name; });
  $('#uploadNoticeCheck').addEventListener('change', e => $('#acceptUploadNotice').disabled = !e.target.checked);
  $('#acceptUploadNotice').onclick = () => { storage.set('bargain_upload_notice', 'accepted'); hideModal('uploadNoticeModal'); $('#productImage').click(); };
  $('#productSearch').addEventListener('input', event => { const q = event.target.value.trim().toLowerCase(); $$('.market-item').forEach(row => { const p = state.data.products.find(item => Number(item.id) === Number(row.dataset.productId)); row.classList.toggle('hidden', !(`${p.name} ${p.description}`).toLowerCase().includes(q)); }); });
  window.addEventListener('keydown', event => { if (event.key === 'Escape') $$('.modal:not(.hidden)').forEach(modal => { if (!['disclaimerGate'].includes(modal.id)) modal.classList.add('hidden'); }); });
}

document.addEventListener('DOMContentLoaded', async () => {
  initEvents();
  $('#profileName').textContent = storage.get('bargain_display_name');
  if (storage.get('bargain_disclaimer') === 'accepted') { $('#disclaimerGate').classList.add('hidden'); await bootstrap(); }
  showPage(location.hash.slice(1) || 'home');
});
