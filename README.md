# Pangrova Studio

Pangrova Studio 是通用数据库客户端。Python 命令行入口可直连 PostgreSQL 和 MySQL，其他数据库可注册本地连接器。详见 [Connect 客户端与安装说明](clients/python/README.md)。本仓库当前可运行浏览器原型，提供 SQL 编辑、结果预览、查询历史、Dashboard 文件导入导出和本地 Data Agent。连接、查询回执、Profile 与分析结果均来自演示数据。生产客户端和桌面端的设计见 [DESIGN.md](DESIGN.md)。

## 运行浏览器工作台

使用 Node.js 24.15 或更高的 24.x 版本，在仓库根目录执行：

```sh
npm ci
npm run dev
```

默认地址为 `http://127.0.0.1:5173`。打开 Workbench，运行示例 SQL 即可查看查询状态和结果预览。工作区配置与草稿保存在当前浏览器中。请使用演示连接和示例数据。

## 验证

```sh
npm test
npm run build
```

`npm test` 运行 Vitest 与 jsdom 测试。`npm run build` 先执行 TypeScript 类型检查，再生成 `dist/`。每个 PR 和推送到 main 的提交均运行单元测试，并用 Chromium 验证生产构建上的查询、CSV/JSONL 下载和收据恢复。本地可通过 `npm run test:e2e` 运行同一浏览器用例。[浏览器安装和运行说明](e2e/README.md)

## 模块验收矩阵

| 模块 | 当前可验证的功能 | 生产验收所需证据 |
| --- | --- | --- |
| 通用 Connect | PostgreSQL、MySQL 驱动和本地命令行，支持带 TLS 的只读查询、逐行消费、有界 JSONL 预览和第三方驱动 | 验证各数据库发行版本与驱动组合。桌面连接入口需在原生宿主中另行验收。 |
| Pangrova Python / Rust SDK 与共享契约 | [协议与验收设计](DESIGN.md#11-跨语言客户端契约) | 固定匹配版本的服务端、Java DTO 或官方契约样本。以同一只读身份对照状态、错误、Arrow schema 与值，验证安装、恢复、取消和排空。 |
| 连接与元数据 | 浏览器演示连接、对象树与 SQL 编辑器 | 通过 Rust 客户端和 macOS Keychain 建立认证连接，以当前角色执行 SHOW 与 LIMIT 0。 |
| 查询生命周期 | 本地模拟提交、进度、取消与重启提示 | 在 Standalone 和双 Worker 集群核对真实回执、幂等提交、取消后的 drain，以及重启恢复。 |
| 结果、导出与 Profile | 表格与 JSON 预览、演示 Profile、保留行的 CSV/JSONL 下载 | 共用一次 Flight 读取；核对类型、百万行导出、Arrow IPC/Parquet、内存和磁盘上限、取消清理及真实 Profile。 |
| 业务 Data Agent | 可注入流式 provider；默认 provider 根据演示数据生成结构化答复 | 验证真实只读查询、证据溯源、上下文和行数预算、终态与取消。 |
| Dashboard | 基于浏览器存储的仪表盘和可移植 JSON 文件 | 验证稳定 ID、文件往返、只读身份下的独立 widget 刷新、查询失败隔离。 |
| MCP、桌面与运维 | MCP 策略界面与判定测试；浏览器构建 | 验证 rmcp 传输与实际授权、脱敏及资源上限、Tauri 桌面端、Keychain、干净机器安装和原生端到端链路。 |

完整场景与退出条件见[测试与验收](DESIGN.md#18-测试与验收)。
