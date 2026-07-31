<?php
declare(strict_types=1);
require __DIR__ . '/config.php';

try {
    $pdo = db();
    assert_disclaimer();
    $user = require_user($pdo);
    $action = $_GET['action'] ?? 'bootstrap';
    $input = body();

    if ($action === 'bootstrap') {
        $products = $pdo->prepare("SELECT p.id,p.seller_id,p.name,p.description,p.image_path,p.original_price,p.views,p.created_at,u.display_name seller_name,
            (SELECT COUNT(*) FROM comments c WHERE c.product_id=p.id) comment_count,
            (SELECT status FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_status,
            (p.seller_id=?) is_mine
            FROM products p JOIN users u ON u.id=p.seller_id ORDER BY p.created_at DESC");
        $products->execute([$user['id'], $user['id']]);

        $counts = $pdo->prepare("SELECT
            SUM(status='success') success_count,
            SUM(status='failed') failed_count
            FROM bargains WHERE user_id=?");
        $counts->execute([$user['id']]);
        $myCounts = $counts->fetch() ?: ['success_count' => 0, 'failed_count' => 0];

        $history = $pdo->prepare("SELECT b.status,b.attempts,b.last_offer,b.updated_at,p.id product_id,p.name,p.image_path
            FROM bargains b JOIN products p ON p.id=b.product_id WHERE b.user_id=? AND b.status!='active' ORDER BY b.updated_at DESC");
        $history->execute([$user['id']]);

        $seller = $pdo->prepare("SELECT p.id,p.name,p.description,p.image_path,p.original_price,p.target_price,p.cost_price,p.views,p.created_at,
            SUM(b.status='success') success_count,SUM(b.status='failed') failed_count
            FROM products p LEFT JOIN bargains b ON b.product_id=p.id WHERE p.seller_id=? GROUP BY p.id ORDER BY p.created_at DESC");
        $seller->execute([$user['id']]);

        $successes = (int)($myCounts['success_count'] ?? 0);
        json_response(['ok' => true, 'data' => [
            'user' => $user,
            'products' => $products->fetchAll(),
            'buyerStats' => ['success' => $successes, 'failed' => (int)($myCounts['failed_count'] ?? 0)],
            'history' => $history->fetchAll(),
            'sellerProducts' => $seller->fetchAll(),
            'achievement' => achievement_for($successes),
        ]]);
    }

    if ($action === 'product') {
        $id = (int)($_GET['id'] ?? 0);
        $pdo->prepare('UPDATE products SET views=views+1 WHERE id=?')->execute([$id]);
        $stmt = $pdo->prepare("SELECT p.id,p.seller_id,p.name,p.description,p.image_path,p.original_price,p.views,u.display_name seller_name,
            (p.seller_id=?) is_mine,(SELECT status FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_status,
            (SELECT attempts FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_attempts,
            (SELECT last_offer FROM bargains b WHERE b.product_id=p.id AND b.user_id=? LIMIT 1) my_last_offer
            FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=?");
        $stmt->execute([$user['id'], $user['id'], $user['id'], $user['id'], $id]);
        $product = $stmt->fetch();
        if (!$product) json_response(['ok' => false, 'error' => '商品不存在或已下架。'], 404);
        $comments = $pdo->prepare('SELECT c.id,c.content,c.created_at,u.display_name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.product_id=? ORDER BY c.created_at DESC LIMIT 30');
        $comments->execute([$id]);
        json_response(['ok' => true, 'data' => ['product' => $product, 'comments' => $comments->fetchAll()]]);
    }

    if ($action === 'profile' && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $name = clean_text($input['display_name'] ?? '', 30, '昵称');
        $pdo->prepare('UPDATE users SET display_name=? WHERE id=?')->execute([$name, $user['id']]);
        json_response(['ok' => true, 'message' => '昵称已更新。']);
    }

    if ($action === 'save-product' && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $id = (int)($input['id'] ?? 0);
        $name = clean_text($input['name'] ?? '', 60, '商品名称');
        $description = clean_text($input['description'] ?? '', 500, '商品介绍');
        $original = money($input['original_price'] ?? null, '商品原价');
        $target = money($input['target_price'] ?? null, '商品优惠价');
        $cost = money($input['cost_price'] ?? null, '商品成本价');
        if (!($original > $target && $target > $cost)) {
            json_response(['ok' => false, 'error' => '价格必须满足：原价 > 优惠价 > 成本价。'], 422);
        }
        if ($id > 0) {
            $owner = $pdo->prepare('SELECT image_path FROM products WHERE id=? AND seller_id=?');
            $owner->execute([$id, $user['id']]);
            $existing = $owner->fetch();
            if (!$existing) json_response(['ok' => false, 'error' => '无权编辑该商品。'], 403);
            $image = isset($_FILES['image']) && ($_FILES['image']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE
                ? save_upload($_FILES['image']) : $existing['image_path'];
            $stmt = $pdo->prepare('UPDATE products SET name=?,description=?,image_path=?,original_price=?,target_price=?,cost_price=? WHERE id=? AND seller_id=?');
            $stmt->execute([$name, $description, $image, $original, $target, $cost, $id, $user['id']]);
            json_response(['ok' => true, 'message' => '商品已更新。']);
        }
        $image = save_upload($_FILES['image'] ?? []);
        $stmt = $pdo->prepare('INSERT INTO products (seller_id,name,description,image_path,original_price,target_price,cost_price) VALUES (?,?,?,?,?,?,?)');
        $stmt->execute([$user['id'], $name, $description, $image, $original, $target, $cost]);
        json_response(['ok' => true, 'message' => '模拟商品发布成功。', 'id' => (int)$pdo->lastInsertId()]);
    }

    if ($action === 'delete-product' && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $id = (int)($input['id'] ?? 0);
        $stmt = $pdo->prepare('SELECT image_path FROM products WHERE id=? AND seller_id=?');
        $stmt->execute([$id, $user['id']]);
        $product = $stmt->fetch();
        if (!$product) json_response(['ok' => false, 'error' => '无权删除该商品。'], 403);
        $pdo->prepare('DELETE FROM products WHERE id=? AND seller_id=?')->execute([$id, $user['id']]);
        $path = dirname(__DIR__) . $product['image_path'];
        if (is_file($path)) @unlink($path);
        json_response(['ok' => true, 'message' => '商品已删除。']);
    }

    if ($action === 'bargain' && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $productId = (int)($input['product_id'] ?? 0);
        $offer = money($input['offer'] ?? null, '出价');
        $pdo->beginTransaction();
        $productStmt = $pdo->prepare('SELECT id,seller_id,original_price,target_price,cost_price FROM products WHERE id=? FOR UPDATE');
        $productStmt->execute([$productId]);
        $product = $productStmt->fetch();
        if (!$product) { $pdo->rollBack(); json_response(['ok' => false, 'error' => '商品不存在或已下架。'], 404); }
        if ((int)$product['seller_id'] === (int)$user['id']) { $pdo->rollBack(); json_response(['ok' => false, 'error' => '不能对自己发布的商品砍价。'], 403); }
        if ($offer > (float)$product['original_price']) { $pdo->rollBack(); json_response(['ok' => false, 'error' => '出价不能高于商品原价。'], 422); }

        $bargainStmt = $pdo->prepare('SELECT * FROM bargains WHERE user_id=? AND product_id=? FOR UPDATE');
        $bargainStmt->execute([$user['id'], $productId]);
        $bargain = $bargainStmt->fetch();
        if (!$bargain) {
            $pdo->prepare('INSERT INTO bargains (user_id,product_id) VALUES (?,?)')->execute([$user['id'], $productId]);
            $bargain = ['id' => (int)$pdo->lastInsertId(), 'attempts' => 0, 'last_offer' => null, 'status' => 'active'];
        }
        if ($bargain['status'] !== 'active') { $pdo->rollBack(); json_response(['ok' => false, 'error' => '同一商品无法重复砍价。'], 409); }
        if ($bargain['last_offer'] !== null && $offer <= (float)$bargain['last_offer']) { $pdo->rollBack(); json_response(['ok' => false, 'error' => '本次出价必须高于上一次出价。'], 422); }

        $attempt = (int)$bargain['attempts'] + 1;
        $isSuccess = $offer >= (float)$product['target_price'] && $offer - (float)$product['target_price'] <= 5.00001;
        $status = $isSuccess ? 'success' : ($attempt >= 3 ? 'failed' : 'active');
        $pdo->prepare('INSERT INTO bargain_offers (bargain_id,offer_price,attempt_no) VALUES (?,?,?)')->execute([$bargain['id'], $offer, $attempt]);
        $pdo->prepare('UPDATE bargains SET attempts=?,last_offer=?,status=? WHERE id=?')->execute([$attempt, $offer, $status, $bargain['id']]);

        $special = $attempt === 1 && abs($offer - (float)$product['cost_price']) < 0.001
            ? '独具慧眼，拿到了成本价，再努力一把拿到优惠价。' : null;
        $achievement = null;
        if ($isSuccess) {
            $count = $pdo->prepare("SELECT COUNT(*) FROM bargains WHERE user_id=? AND status='success'");
            $count->execute([$user['id']]);
            $successes = (int)$count->fetchColumn();
            if (in_array($successes, [3,7,12,18,25], true)) $achievement = achievement_for($successes);
        }
        $pdo->commit();
        json_response(['ok' => true, 'data' => [
            'status' => $status, 'attempts' => $attempt, 'remaining' => max(0, 3 - $attempt),
            'special' => $special, 'achievement' => $achievement,
            'message' => $isSuccess ? '砍价成功！这次眼光和策略都很棒。' : ($status === 'failed' ? '砍价失败，本轮三次机会已用完。' : '还差一点，下一次出价要更高哦。'),
        ]]);
    }

    if ($action === 'comment' && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $productId = (int)($input['product_id'] ?? 0);
        $content = clean_text($input['content'] ?? '', 200, '留言');
        $exists = $pdo->prepare('SELECT id FROM products WHERE id=?');
        $exists->execute([$productId]);
        if (!$exists->fetch()) json_response(['ok' => false, 'error' => '商品不存在或已下架。'], 404);
        $pdo->prepare('INSERT INTO comments (product_id,user_id,content) VALUES (?,?,?)')->execute([$productId, $user['id'], $content]);
        json_response(['ok' => true, 'message' => '留言发布成功。']);
    }

    json_response(['ok' => false, 'error' => '接口不存在。'], 404);
} catch (PDOException $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log($e->getMessage());
    json_response(['ok' => false, 'error' => '数据库暂时繁忙，请稍后重试。'], 500);
} catch (Throwable $e) {
    error_log($e->getMessage());
    json_response(['ok' => false, 'error' => '服务器暂时无法处理请求。'], 500);
}
