# dot-lib（点·藏书：自托管电子书阅读器）

> 写给 AI 助手 / 新接手者的工程说明。先读这份，再动代码。面向用户的说明见 [README.md](README.md)。本仓库是一个 [ai-space](https://github.com/Zhang-Shubo/ai-space) app，规范见其 `docs/app-spec.md`（spec 1）。

## 铁律

1. **诚实**：取不到就留空 / 报错如实返回，绝不编造。`/api/widget` 失败时返回 `{ok:false, error}`，面板照实显示。
2. **可溯源**：每本书的 `meta.json` 记 `addedAt`、`sourceFormat`；进度记 `updatedAt`。
3. **只增不改**：划线列表只追加、改色、删除；历史 `meta.json` 字段只加不删（老书没有 `format` 字段，读时归一化为 epub）。
4. **配置只走环境变量**：真实凭证只在 `.env`（gitignore）或 ai-space 生成的 `space.env`；仓库只有 `.env.example`。
5. **只监听 127.0.0.1**：对外由隧道 / 反代负责；Docker 镜像是唯一 `HOST=0.0.0.0` 的地方。

## 技术栈与运行模型

- 后端：Bun + Hono（`Bun.serve`，`hono/bun` 的静态文件）+ `@aws-sdk/client-s3`，Bun 直接跑 TS，无构建步骤、无运行时转译。
- 前端：Vite + 原生 TS + epub.js + pdf.js + vendor 的 mobi.js；构建产物 `dist/client/` **提交进仓库**，服务器不跑 vite。
- 存储：只有对象存储（Cloudflare R2 或任意 S3 兼容；没有桶的 space 上是 `BLOB_URL=file://…` 的目录存储，同一套 key），无数据库。key 布局 `books/<id>/{meta.json, book.epub|book.pdf, cover, highlights.json, progress.json}`。
- 运行：服务器上用户级 systemd 单元 `dot-lib`，工作目录 `~/.ai-space/apps/dot-lib`，`127.0.0.1:8787`（git 部署，`space.yaml` spec 1）。
- 安装包：`space.release.yaml`（spec 2）描述 `.spaceapp`，`bun run bundle` 把服务端打成 `dist/server/index.js`（不提交），由 space 按需拉起、分配 `PORT`、交接 `BLOB_URL`。打 `v<version>` tag 后 `.github/workflows/release.yml` 构建、签名、发布（需要仓库 secret `SPACE_SIGN_KEY`）。

## 目录结构

```
space.yaml            ★ ai-space 清单（spec 1，git 部署）：service / widgets / storage.blobs
space.release.yaml    ★ 安装包清单（spec 2）：组件与 space.yaml 必须一致，server/release.test.ts 检查
scripts/pack.ts         `bun run pack`：经 ai-space 的 `space app release` 打两个 .spaceapp
.github/workflows/release.yml  打 `v<version>` tag 后构建、签名、发布
server/
├── index.ts          ★ 全部路由：/healthz、/api/books*、/api/widget、静态文件、优雅退出
├── config.ts         DEFAULTS = space.yaml 的 service.env（安装包没有 service.env）
├── widget.ts         面板小组件 items + blocks 的组装（纯函数，widget.test.ts 测）
├── r2.ts             ★ 存储：BLOB_URL（s3:// + S3_*，或 file:// 目录）优先，R2_* 兜底；前缀在这层加减（r2.test.ts）
└── types.ts          BookMeta / Highlight / Progress
web/
├── index.html
├── src/
│   ├── main.ts       前端入口（hash 路由：书架 / 阅读器）
│   ├── library.ts    书架、上传（含分片上传、MOBI 转 EPUB）
│   ├── reader.ts     EPUB 阅读器、划线、进度
│   ├── pdf-reader.ts PDF 阅读器
│   ├── mobi-to-epub.ts
│   ├── share-card.ts 摘录分享卡片（canvas）
│   ├── themes.ts / style.css
│   └── vendor/mobi.js  逐字 vendor 自 foliate-js（MIT）
├── public/favicon.svg  app 图标（space.yaml 的 icon）
└── vite.config.ts    pdfjs-assets 插件：cmaps / 字体 / wasm
dist/client/          前端构建产物（提交）
deploy/dot-lib.service  用户级 systemd 单元模板（@DIR@ 由 deploy.sh 替换）
deploy.sh             构建 → rsync → 装 unit → 重启 → /healthz
Dockerfile, docker-compose.yml  备选方案，当前未用
```

## 核心约定

- 服务端所有 key 相对于 store 根（`books/<id>/...`），`BLOB_URL` 的前缀只在 `r2.ts` 里加减，其他代码不知道前缀存在。
- 分片上传是无状态的：`uploadId` 和 part 列表由客户端保存并随请求带回。
- 面板小组件契约（ai-space app-spec，`widgets[].kind: items` + blocks）：`GET /api/widget` → `{ok:true, items:[{text,url,time}], asOf, staleAfter, blocks}`，逻辑在 `server/widget.ts`（测试 `server/widget.test.ts`）。`items` 取最近有阅读动静的 3 本，口径与书架一致（读完 / 读至 N% / 未读），给老面板兜底；`blocks` 是在读（已开始、未读完）的书，最近读的在前，每本一个 `progress` 块（百分比、作者作 caption），最多 6 个，第一个是 hero；没有在读的书就是 `[]`。书名只在显示时清理（去下载站标记、丛书名、长营销括号）。app 只存每本书最后一次进度，没有读完时间和逐日记录，所以不出“本月读完 / 本周阅读天数”这类 metric。`url` 是路径（`/#/read/<id>`），由面板按 app 的地址解析；不再有 `PUBLIC_BASE`。
- `/healthz` 只回答进程活着，不碰对象存储；桶是否正常看 `/api/books`。
- 收到 SIGTERM 后停止接新连接、等在途请求、最多 8 秒退出。
- 缓存策略：`/assets/*` 永久缓存（带 hash），`/pdfjs/*` 一天，其余 `no-cache`。

## 常用命令

```bash
bun install
bun run dev                                    # Bun 自动读 .env；后端 :8787，前端 :5173
eval "$(bun <ai-space>/src/index.ts env dot-lib)" && bun run dev   # 用 ai-space 供给的存储变量
bun run typecheck
bun test                                       # server/*.test.ts
bun run build                                  # vite build → dist/client（提交产物）+ 服务端类型检查
bun run bundle                                 # build + 服务端打包成 dist/server/index.js（安装包用，不提交）
SPACE_CLI=<ai-space>/src/index.ts bun run pack -- --out <dir> [--sign-key <pem>]   # 本地构建两个 .spaceapp
DEPLOY_HOST=<host> ./deploy.sh
```

## 环境变量

| 变量 | 必填 | 说明 |
|------|------|------|
| `PORT` | 否 | 默认 8787；ai-space 按 `space.yaml` 的 `service.port` 传入 |
| `HOST` | 否 | 默认 `127.0.0.1`（`server/config.ts` 的 `DEFAULTS`，与 `space.yaml` 的 `service.env` 相同）；只有 Docker 镜像设 `0.0.0.0` |
| `BLOB_URL` + `S3_ENDPOINT` / `S3_REGION` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | 二选一 | ai-space 写进 `~/.ai-space/data/dot-lib/space.env`，unit 加载 |
| `R2_BUCKET` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` + `R2_ENDPOINT` 或 `R2_ACCOUNT_ID` | 二选一 | 脱离 ai-space 时的独立配置 |

真实值在部署机 `.env` 与 `space.env`，仓库只有 `.env.example`。

安装包没有 `service.env`：服务端默认值（`server/config.ts` 的 `DEFAULTS`）就是 `space.yaml` 里 `service.env` 的值（`NODE_ENV` 服务端不读），`server/release.test.ts` 检查两者一致；某台机器要改就写进 `<workspace>/data/dot-lib/.env`。

## The system bar

Inside ai-space the page's own header folds away and the panel's one bar stands over the app.
Every control in the header that the person needs carries `data-space-item` (`="main"` for the main
action, `="back"` for the way out of what is open), or it cannot be reached there; the seal and the name do not carry it. The reader's page colours are the reader's own setting and do not follow the panel's theme. Keep the
`bar.js` line in the page's `<head>`
(docs/app-spec.md#the-system-bar in ai-space).

## 部署与运维

- 部署：`DEPLOY_HOST=<host> ./deploy.sh`，默认目录 `~/.ai-space/apps/dot-lib`，unit 每次重装，免 sudo。
- 重启：`systemctl --user restart dot-lib`
- 日志：`journalctl --user -u dot-lib -f`
- 健康检查：`curl -s 127.0.0.1:8787/healthz`
- 存储交接：ai-space 同步时按 `space.yaml` 的 `storage.blobs` 写 `space.env`；桶名来自 ai-space 的 `SPACE_S3_BUCKET`，`prefix: ""` 是为了沿用桶里已有的 `books/...` 布局。

## 安装包（spec 2）

- `bun run bundle`：vite 构建页面到 `dist/client/`，再把服务端打成 `dist/server/index.js`；包里带 `dist/client`、`dist/server`、图标。
- `SPACE_CLI=<ai-space>/src/index.ts bun run pack -- --out <dir> [--sign-key <pem>]` 出 `dot-lib-<version>.spaceapp` 和带源码的 `-source` 包；源码包按 `build.source` 列表，不带 `deploy/`、`deploy.sh`、Docker 文件（`server/release.test.ts` 要求新的顶层文件必须归到一边）。
- 发版：同时改 `package.json` 和 `space.release.yaml` 的 `version`，打 `v<version>` tag；workflow 需要仓库 secret `SPACE_SIGN_KEY`。
- 同一个 `apps/dot-lib` 目录不能既由 git 部署又由安装包占用（ai-space `docs/package-migration.md`）。

## 已知坑

- 老的系统级 unit 与 `~/.awesome-agent` 目录已于 2026-09-07 移除，现在只有用户级 unit。
- `Bun.serve` 默认 10 秒无数据就断开连接；`server/index.ts` 设了 `idleTimeout: 255`（上限），慢速分片上传和大文件才不会被切断。
- 打包后的 `dist/server/index.js` 启动时 `process.chdir` 到 app 根目录，静态文件 `./dist/client` 才找得到；不要用 `new URL(...).pathname` 取文件路径（Windows 上不对），用 `Bun.fileURLToPath`。
- `dist/client/` 是提交的，改了前端记得 `bun run build` 再提交，否则服务器拿到的是旧页面。
- `BLOB_URL` 的 `prefix` 一旦非空，桶里已有的 `books/...` 对象就看不见了；这个 app 必须保持 `prefix: ""`。
- 多台机器共用同一个 R2 桶时（本桶与另一项目共享），删除操作只删 `books/<id>/` 前缀下的 key，不要动其他前缀。
- Cloudflare 免费版单请求上传上限 100MB，所以大文件走分片上传（8MB 一片）。
