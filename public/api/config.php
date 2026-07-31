<?php
declare(strict_types=1);

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $host = getenv('DB_HOST') ?: '127.0.0.1';
    $port = getenv('DB_PORT') ?: '3306';
    $name = getenv('DB_NAME') ?: 'bargain_game';
    $user = getenv('DB_USER') ?: 'root';
    $pass = getenv('DB_PASSWORD') ?: '';
    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $pdo;
}

function json_response(array $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function body(): array
{
    $type = $_SERVER['CONTENT_TYPE'] ?? '';
    if (str_contains($type, 'application/json')) {
        $decoded = json_decode(file_get_contents('php://input') ?: '{}', true);
        return is_array($decoded) ? $decoded : [];
    }
    return $_POST;
}

function require_user(PDO $pdo): array
{
    $token = trim($_SERVER['HTTP_X_BROWSER_TOKEN'] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/', $token)) {
        json_response(['ok' => false, 'error' => '身份标识无效，请刷新页面重试。'], 401);
    }
    $name = trim(rawurldecode($_SERVER['HTTP_X_DISPLAY_NAME'] ?? rawurlencode('砍价玩家')));
    $name = mb_substr($name ?: '砍价玩家', 0, 30);
    $stmt = $pdo->prepare('INSERT INTO users (browser_token, display_name) VALUES (?, ?) ON DUPLICATE KEY UPDATE display_name = VALUES(display_name)');
    $stmt->execute([$token, $name]);
    $stmt = $pdo->prepare('SELECT id, display_name FROM users WHERE browser_token = ?');
    $stmt->execute([$token]);
    return $stmt->fetch();
}

function assert_disclaimer(): void
{
    if (($_SERVER['HTTP_X_DISCLAIMER_ACCEPTED'] ?? '') !== '1') {
        json_response(['ok' => false, 'error' => '请先阅读并同意免责声明。'], 403);
    }
}

function clean_text(mixed $value, int $max, string $label): string
{
    $text = trim((string)$value);
    if ($text === '') json_response(['ok' => false, 'error' => "请填写{$label}。"], 422);
    if (mb_strlen($text) > $max) json_response(['ok' => false, 'error' => "{$label}不能超过 {$max} 个字。"], 422);
    return $text;
}

function money(mixed $value, string $label): float
{
    if (!is_numeric($value)) json_response(['ok' => false, 'error' => "{$label}必须是有效数字。"], 422);
    $number = round((float)$value, 2);
    if ($number <= 0 || $number > 99999999) json_response(['ok' => false, 'error' => "{$label}超出允许范围。"], 422);
    return $number;
}

function achievement_for(int $successes): ?array
{
    $levels = [
        25 => ['title' => '砍价战将', 'fireworks' => 5, 'gesture' => '🫳'],
        18 => ['title' => '砍价猛将', 'fireworks' => 4, 'gesture' => '👏'],
        12 => ['title' => '砍价干将', 'fireworks' => 3, 'gesture' => '👍'],
        7 => ['title' => '砍价先锋', 'fireworks' => 2, 'gesture' => ''],
        3 => ['title' => '砍价新兵', 'fireworks' => 1, 'gesture' => ''],
    ];
    foreach ($levels as $count => $data) {
        if ($successes >= $count) return ['count' => $count] + $data;
    }
    return null;
}

function save_upload(array $file): string
{
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) json_response(['ok' => false, 'error' => '请选择要上传的图片。'], 422);
    $max = (int)(getenv('MAX_UPLOAD_BYTES') ?: 5242880);
    if (($file['size'] ?? 0) > $max) json_response(['ok' => false, 'error' => '图片不能超过 5MB。'], 422);
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
    $allowed = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];
    if (!isset($allowed[$mime]) || @getimagesize($file['tmp_name']) === false) {
        json_response(['ok' => false, 'error' => '仅支持有效的 JPG、PNG、WebP 图片。'], 422);
    }
    $filename = bin2hex(random_bytes(20)) . '.' . $allowed[$mime];
    $target = dirname(__DIR__) . '/uploads/' . $filename;
    if (!move_uploaded_file($file['tmp_name'], $target)) json_response(['ok' => false, 'error' => '图片保存失败，请稍后重试。'], 500);
    return '/uploads/' . $filename;
}
