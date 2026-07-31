const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const fail = (message, status = 422) => { const error = new Error(message); error.status = status; throw error; };
const text = (value, max, label) => { const result = String(value ?? '').trim(); if (!result) fail(`请填写${label}。`); if ([...result].length > max) fail(`${label}不能超过 ${max} 个字。`); return result; };
const money = (value, label) => { const result = Math.round(Number(value) * 100) / 100; if (!Number.isFinite(result) || result <= 0 || result > 99999999) fail(`${label}必须是有效数字。`); return result; };
const achievements = [
  { count: 25, title: '砍价战将', fireworks: 5, gesture: '🫳' },
  { count: 18, title: '砍价猛将', fireworks: 4, gesture: '👏' },
  { count: 12, title: '砍价干将', fireworks: 3, gesture: '👍' },
  { count: 7, title: '砍价先锋', fireworks: 2, gesture: '' },
  { count: 3, title: '砍价新兵', fireworks: 1, gesture: '' },
];
const achievementFor = count => achievements.find(item => count >= item.count) || null;
export function evaluateOffer({ targetPrice, costPrice, attempt, lastOffer }, offer) {
  if (lastOffer != null && offer <= Number(lastOffer)) return { valid: false, error: '本次出价必须高于上一次出价。' };
  const success = offer >= Number(targetPrice) && offer - Number(targetPrice) <= 5.00001;
  const status = success ? 'success' : attempt >= 3 ? 'failed' : 'active';
  return { valid: true, success, status, special: attempt === 1 && Math.abs(offer - Number(costPrice)) < .001 };
}

async function inputOf(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) return await request.json();
  if (type.includes('multipart/form-data')) return Object.fromEntries(await request.formData());
  return {};
}

async function requireUser(request, env) {
  if (request.headers.get('x-disclaimer-accepted') !== '1') fail('请先阅读并同意免责声明。', 403);
  const token = (request.headers.get('x-browser-token') || '').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) fail('身份标识无效，请刷新页面重试。', 401);
  let decodedName = '砍价玩家';
  try { decodedName = decodeURIComponent(request.headers.get('x-display-name') || encodeURIComponent('砍价玩家')); } catch {}
  const displayName = text(decodedName, 30, '昵称');
  await env.DB.prepare('INSERT INTO users(browser_token,display_name) VALUES(?,?) ON CONFLICT(browser_token) DO UPDATE SET display_name=excluded.display_name').bind(token, displayName).run();
  return await env.DB.prepare('SELECT id,display_name FROM users WHERE browser_token=?').bind(token).first();
}

function extensionFor(file) {
  const allowed = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  if (!(file instanceof File) || !allowed[file.type]) fail('仅支持有效的 JPG、PNG、WebP 图片。');
  if (file.size > 5 * 1024 * 1024) fail('图片不能超过 5MB。');
  return allowed[file.type];
}

async function saveImage(file, env) {
  const ext = extensionFor(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const valid = ext === 'jpg' ? bytes[0] === 0xff && bytes[1] === 0xd8 : ext === 'png' ? bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 : String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!valid) fail('图片内容与文件格式不符。');
  const key = `${crypto.randomUUID()}.${ext}`;
  await env.UPLOADS.put(key, bytes, { httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' } });
  return `/uploads/${key}`;
}

async function bootstrap(env, user) {
  const products = await env.DB.prepare(`SELECT p.id,p.seller_id,p.name,p.description,p.image_path,p.original_price,p.views,p.created_at,u.display_name seller_name,
    (SELECT COUNT(*) FROM comments c WHERE c.product_id=p.id) comment_count,
    (SELECT status FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_status,
    CASE WHEN p.seller_id=? THEN 1 ELSE 0 END is_mine FROM products p JOIN users u ON u.id=p.seller_id ORDER BY p.created_at DESC`).bind(user.id, user.id).all();
  const counts = await env.DB.prepare(`SELECT COALESCE(SUM(status='success'),0) success_count,COALESCE(SUM(status='failed'),0) failed_count FROM bargains WHERE user_id=?`).bind(user.id).first();
  const history = await env.DB.prepare(`SELECT b.status,b.attempts,b.last_offer,b.updated_at,p.id product_id,p.name,p.image_path FROM bargains b JOIN products p ON p.id=b.product_id WHERE b.user_id=? AND b.status!='active' ORDER BY b.updated_at DESC`).bind(user.id).all();
  const seller = await env.DB.prepare(`SELECT p.id,p.name,p.description,p.image_path,p.original_price,p.target_price,p.cost_price,p.views,p.created_at,COALESCE(SUM(b.status='success'),0) success_count,COALESCE(SUM(b.status='failed'),0) failed_count FROM products p LEFT JOIN bargains b ON b.product_id=p.id WHERE p.seller_id=? GROUP BY p.id ORDER BY p.created_at DESC`).bind(user.id).all();
  const success = Number(counts?.success_count || 0);
  return json({ ok: true, data: { user, products: products.results, buyerStats: { success, failed: Number(counts?.failed_count || 0) }, history: history.results, sellerProducts: seller.results, achievement: achievementFor(success) } });
}

async function getProduct(url, env, user) {
  const id = Number(url.searchParams.get('id') || 0);
  await env.DB.prepare('UPDATE products SET views=views+1 WHERE id=?').bind(id).run();
  const product = await env.DB.prepare(`SELECT p.id,p.seller_id,p.name,p.description,p.image_path,p.original_price,p.views,u.display_name seller_name,
    CASE WHEN p.seller_id=? THEN 1 ELSE 0 END is_mine,(SELECT status FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_status,
    (SELECT attempts FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_attempts,
    (SELECT last_offer FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_last_offer
    FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=?`).bind(user.id,user.id,user.id,user.id,id).first();
  if (!product) fail('商品不存在或已下架。', 404);
  const comments = await env.DB.prepare('SELECT c.id,c.content,c.created_at,u.display_name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.product_id=? ORDER BY c.created_at DESC LIMIT 30').bind(id).all();
  return json({ ok: true, data: { product, comments: comments.results } });
}

async function saveProduct(request, env, user) {
  const data = await inputOf(request), id = Number(data.id || 0);
  const name = text(data.name, 60, '商品名称'), description = text(data.description, 500, '商品介绍');
  const original = money(data.original_price, '商品原价'), target = money(data.target_price, '商品优惠价'), cost = money(data.cost_price, '商品成本价');
  if (!(original > target && target > cost)) fail('价格必须满足：原价 > 优惠价 > 成本价。');
  if (id) {
    const existing = await env.DB.prepare('SELECT image_path FROM products WHERE id=? AND seller_id=?').bind(id,user.id).first();
    if (!existing) fail('无权编辑该商品。', 403);
    const hasImage = data.image instanceof File && data.image.size > 0;
    const image = hasImage ? await saveImage(data.image, env) : existing.image_path;
    await env.DB.prepare('UPDATE products SET name=?,description=?,image_path=?,original_price=?,target_price=?,cost_price=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND seller_id=?').bind(name,description,image,original,target,cost,id,user.id).run();
    if (hasImage) await env.UPLOADS.delete(existing.image_path.replace('/uploads/',''));
    return json({ ok: true, message: '商品已更新。' });
  }
  if (!(data.image instanceof File) || !data.image.size) fail('请选择要上传的图片。');
  const image = await saveImage(data.image, env);
  const result = await env.DB.prepare('INSERT INTO products(seller_id,name,description,image_path,original_price,target_price,cost_price) VALUES(?,?,?,?,?,?,?)').bind(user.id,name,description,image,original,target,cost).run();
  return json({ ok: true, message: '模拟商品发布成功。', id: result.meta.last_row_id });
}

async function deleteProduct(request, env, user) {
  const { id } = await inputOf(request);
  const product = await env.DB.prepare('SELECT image_path FROM products WHERE id=? AND seller_id=?').bind(Number(id),user.id).first();
  if (!product) fail('无权删除该商品。', 403);
  await env.DB.prepare('DELETE FROM products WHERE id=? AND seller_id=?').bind(Number(id),user.id).run();
  await env.UPLOADS.delete(product.image_path.replace('/uploads/',''));
  return json({ ok: true, message: '商品已删除。' });
}

async function bargain(request, env, user) {
  const data = await inputOf(request), productId = Number(data.product_id), offer = money(data.offer, '出价');
  const product = await env.DB.prepare('SELECT id,seller_id,original_price,target_price,cost_price FROM products WHERE id=?').bind(productId).first();
  if (!product) fail('商品不存在或已下架。', 404);
  if (Number(product.seller_id) === Number(user.id)) fail('不能对自己发布的商品砍价。', 403);
  if (offer > Number(product.original_price)) fail('出价不能高于商品原价。');
  let round = await env.DB.prepare('SELECT * FROM bargains WHERE user_id=? AND product_id=?').bind(user.id,productId).first();
  if (!round) {
    await env.DB.prepare('INSERT OR IGNORE INTO bargains(user_id,product_id) VALUES(?,?)').bind(user.id,productId).run();
    round = await env.DB.prepare('SELECT * FROM bargains WHERE user_id=? AND product_id=?').bind(user.id,productId).first();
  }
  if (round.status !== 'active') fail('同一商品无法重复砍价。', 409);
  const attempt = Number(round.attempts) + 1;
  const evaluation = evaluateOffer({ targetPrice: product.target_price, costPrice: product.cost_price, attempt, lastOffer: round.last_offer }, offer);
  if (!evaluation.valid) fail(evaluation.error);
  const isSuccess = evaluation.success, status = evaluation.status;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO bargain_offers(bargain_id,offer_price,attempt_no) VALUES(?,?,?)').bind(round.id,offer,attempt),
    env.DB.prepare('UPDATE bargains SET attempts=?,last_offer=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status=\'active\'').bind(attempt,offer,status,round.id),
  ]);
  const special = evaluation.special ? '独具慧眼，拿到了成本价，再努力一把拿到优惠价。' : null;
  let achievement = null;
  if (isSuccess) {
    const result = await env.DB.prepare("SELECT COUNT(*) total FROM bargains WHERE user_id=? AND status='success'").bind(user.id).first();
    const successes = Number(result.total);
    if ([3,7,12,18,25].includes(successes)) achievement = achievementFor(successes);
  }
  return json({ ok: true, data: { status, attempts: attempt, remaining: Math.max(0,3-attempt), special, achievement, message: isSuccess ? '砍价成功！这次眼光和策略都很棒。' : status === 'failed' ? '砍价失败，本轮三次机会已用完。' : '还差一点，下一次出价要更高哦。' } });
}

async function routeApi(request, env) {
  const url = new URL(request.url), action = url.searchParams.get('action') || 'bootstrap', user = await requireUser(request, env);
  if (action === 'bootstrap') return bootstrap(env,user);
  if (action === 'product') return getProduct(url,env,user);
  if (action === 'profile' && request.method === 'POST') {
    const data = await inputOf(request), name = text(data.display_name,30,'昵称');
    await env.DB.prepare('UPDATE users SET display_name=? WHERE id=?').bind(name,user.id).run();
    return json({ok:true,message:'昵称已更新。'});
  }
  if (action === 'save-product' && request.method === 'POST') return saveProduct(request,env,user);
  if (action === 'delete-product' && request.method === 'POST') return deleteProduct(request,env,user);
  if (action === 'bargain' && request.method === 'POST') return bargain(request,env,user);
  if (action === 'comment' && request.method === 'POST') {
    const data = await inputOf(request), productId = Number(data.product_id), content = text(data.content,200,'留言');
    if (!await env.DB.prepare('SELECT id FROM products WHERE id=?').bind(productId).first()) fail('商品不存在或已下架。',404);
    await env.DB.prepare('INSERT INTO comments(product_id,user_id,content) VALUES(?,?,?)').bind(productId,user.id,content).run();
    return json({ok:true,message:'留言发布成功。'});
  }
  fail('接口不存在。',404);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === '/api' || url.pathname === '/api/') return await routeApi(request,env);
      if (url.pathname.startsWith('/uploads/')) {
        const object = await env.UPLOADS.get(url.pathname.slice('/uploads/'.length));
        if (!object) return new Response('Not found',{status:404});
        const headers = new Headers(); object.writeHttpMetadata(headers); headers.set('etag',object.httpEtag); headers.set('x-content-type-options','nosniff');
        return new Response(object.body,{headers});
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error(error);
      return json({ok:false,error:error.status ? error.message : '服务器暂时无法处理请求。'}, error.status || 500);
    }
  }
};
