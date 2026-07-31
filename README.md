# 砍价乐园

仅供线上模拟互动娱乐的砍价网页小游戏。所有商品、价格与记录均为虚拟内容，不提供购买、付款、发货或线下交易功能。

线上演示：https://simulated-bargain-game.youweiyu6.workers.dev

## 功能

- 强制勾选免责声明后才可访问
- 商品发布、编辑、删除与原创图片上传提示（首次强制阅读 10 秒）
- 原价 > 优惠价 > 成本价的后端强校验，优惠价与成本价对买家隐藏
- 同商品最多三次且必须递增的出价；自己发布的商品不可砍价
- 成本价彩蛋、成功/失败结果提示、五级成就、烟花与手势动画
- 商品留言、浏览量、买家战绩与卖家统计
- 响应式桌面/移动端界面
- PHP + MySQL 完整实现，以及 Cloudflare Workers + D1 等价线上实现

## 本地运行（PHP + MySQL）

需要 Docker Desktop：

```bash
docker compose up --build
```

打开 `http://localhost:8088`。MySQL 映射到宿主机端口 `3307`，首次启动自动执行 `schema.mysql.sql`。

停止服务：

```bash
docker compose down
```

如使用自己的 Apache/PHP 主机，请把 `public/` 设为站点根目录，导入 `schema.mysql.sql`，并按 `.env.example` 配置环境变量。需要 PHP 8.2+、`pdo_mysql`、`fileinfo` 与 `mbstring` 扩展，并确保 `public/uploads/` 可写。

## Cloudflare 部署

Cloudflare 本身不能运行 PHP/MySQL，因此仓库同时提供行为等价的 Workers + D1 版本。前端文件完全共用。Cloudflare 版把不超过 1MB 的图片以 Data URL 保存到 D1，无需开通 R2 订阅。

1. 安装依赖并登录：

   ```bash
   npm install
   npx wrangler login
   ```

2. 创建资源：

   ```bash
   npx wrangler d1 create bargain-game-db
   ```

3. 把 D1 命令返回的 `database_id` 写入 `wrangler.jsonc`，然后迁移并部署：

   ```bash
   npm run cf:migrate:remote
   npm run deploy
   ```

本地运行 Cloudflare 版本：

```bash
npm run cf:migrate:local
npm run dev
```

## 测试

```bash
npm test
```

完整接口验收还会在 Docker 环境中执行，覆盖发布商品、禁止自砍、递增出价、命中优惠价、重复砍价拦截、留言与卖家统计。

## 安全说明

- 所有数据库操作均使用预处理语句。
- 图片同时验证大小、MIME 与图像内容；上传目录禁用脚本执行。
- 编辑和删除操作均在后端验证商品归属。
- 买家接口不会返回优惠价和成本价。
- 昵称与商品文本在页面输出前统一进行 HTML 转义。
- 生产环境建议增加 Cloudflare Turnstile、速率限制与内容审核流程。

## 设计基准

`design/` 保存主页面、商品市场、卖家中心三张视觉概念稿；前端基于同一暖白、海军蓝、柔和高饱和三色设计系统实现。
