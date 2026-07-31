import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const base = process.env.BASE_URL || 'http://127.0.0.1:8787';
const imagePath = new URL('../design/home-concept.png', import.meta.url);
const seller = randomBytes(32).toString('hex');
const buyer = randomBytes(32).toString('hex');

async function request(action, token, name, options = {}, expected = 200) {
  const headers = new Headers(options.headers || {});
  headers.set('X-Browser-Token', token);
  headers.set('X-Display-Name', encodeURIComponent(name));
  headers.set('X-Disclaimer-Accepted', '1');
  if (options.body && !(options.body instanceof FormData)) headers.set('content-type', 'application/json');
  const response = await fetch(`${base}/api/?action=${action}`, { ...options, headers });
  const payload = await response.json();
  assert.equal(response.status, expected, `${action}: ${JSON.stringify(payload)}`);
  return payload;
}

const form = new FormData();
form.set('name', '接口验收相机');
form.set('description', '由自动化验收创建的虚拟商品。');
form.set('original_price', '199');
form.set('target_price', '80');
form.set('cost_price', '60');
form.set('image', new Blob([await readFile(imagePath)], { type: 'image/png' }), 'qa-product.png');

const created = await request('save-product', seller, '验收卖家', { method: 'POST', body: form });
assert.equal(created.ok, true);
const productId = created.id;

const buyerBootstrap = await request('bootstrap', buyer, '验收买家');
const buyerProduct = buyerBootstrap.data.products.find(item => Number(item.id) === Number(productId));
assert.ok(buyerProduct);
assert.equal('target_price' in buyerProduct, false, '买家接口不应暴露优惠价');
assert.equal('cost_price' in buyerProduct, false, '买家接口不应暴露成本价');

await request('bargain', seller, '验收卖家', { method: 'POST', body: JSON.stringify({ product_id: productId, offer: 80 }) }, 403);
await request(`product&id=${productId}`, buyer, '验收买家');

const first = await request('bargain', buyer, '验收买家', { method: 'POST', body: JSON.stringify({ product_id: productId, offer: 60 }) });
assert.equal(first.data.special, '独具慧眼，拿到了成本价，再努力一把拿到优惠价。');
assert.equal(first.data.status, 'active');

const second = await request('bargain', buyer, '验收买家', { method: 'POST', body: JSON.stringify({ product_id: productId, offer: 80 }) });
assert.equal(second.data.status, 'success');
await request('bargain', buyer, '验收买家', { method: 'POST', body: JSON.stringify({ product_id: productId, offer: 81 }) }, 409);
await request('comment', buyer, '验收买家', { method: 'POST', body: JSON.stringify({ product_id: productId, content: '温柔发言，快乐砍价～' }) });

const sellerBootstrap = await request('bootstrap', seller, '验收卖家');
const stats = sellerBootstrap.data.sellerProducts.find(item => Number(item.id) === Number(productId));
assert.equal(Number(stats.success_count), 1);
assert.ok(Number(stats.views) >= 1);

if (process.env.KEEP_TEST_DATA !== '1') await request('delete-product', seller, '验收卖家', { method: 'POST', body: JSON.stringify({ id: productId }) });
console.log(`集成验收通过：${base}`);
