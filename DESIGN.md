# Pangrova Agent 产品设计、问题定义与落地方案

- 文档状态：Draft for review
- 日期：2026-11-29
- 项目目录：`pangrova-agent`
- 产品工作名：Pangrova Studio
- 第一平台：macOS
- 客户端优先级：Python → Rust → Rust 桌面
- 核心约束：独立项目；优先补齐 Python/Rust 客户端；Pangrova 服务端运行时零改动

---

## 2026-12-04 通用客户端范围

产品面向多种数据库。首批通用 Connect 客户端使用 PostgreSQL 和 Oracle MySQL 的原生驱动，在本机完成认证、只读查询和流式读取；第三方数据库可通过本地驱动扩展。接口与验收条件见 [Connect 方案](clients/python/CONNECT.md)。已有 Pangrova 专属 HTTP/Flight、双 Worker 和 Tauri 桌面设计继续作为对应连接器和图形客户端的后续验收目标。

## 0. 文档阅读指南

本文按以下顺序展开：

1. 用户今天如何使用 Pangrova，为什么需要这个产品；
2. 目标用户在哪些真实场景下遇到什么问题；
3. 产品为什么这样设计，而不是另一个 SQL GUI、BI 或集群控制台；
4. 第一版做什么、不做什么，用户体验如何展开；
5. 为什么先补 Python 和 Rust 客户端；
6. Python/Rust 客户端各自的范围、契约、发布和验收；
7. Rust 桌面如何基于 Rust 客户端构建；
8. 架构、数据流、安全、发布和测试如何落地；
9. 分几个阶段交付，每阶段凭什么验收；
10. 每个场景如何追溯到问题、能力、客户端接口和验收标准。

两个最新决策优先于旧方案：

- 放弃“桌面直接依赖 Java 客户端”的路线；
- 先交付 Python 和 Rust 客户端，再以 Rust 客户端为桌面产品核心。

Pangrova Coordinator、Query、Security、Metadata 等运行时服务端仍然不修改。新增内容集中在客户端 SDK、契约测试、发布工具和 `pangrova-agent` 桌面项目。

---

## 1. 执行摘要

### 1.1 产品一句话

Pangrova Agent 是一个 macOS 桌面 SQL 工作台，通过 Rust 客户端连接已有的 Pangrova 集群，让用户浏览湖仓数据、运行分布式 SQL、理解查询执行、导出结果，并在受控连接上使用 AI Agent。

### 1.2 要解决的问题

Pangrova 当前已有 CLI、JDBC 和 Java HTTP SDK，但缺少：

- Python 原生 Arrow 客户端；
- Rust 原生 Arrow Flight 客户端；
- 完整桌面工作台；
- 统一的结果所有权和导出体验；
- 产品化 MCP 入口。

用户目前需要在终端、Java 程序和临时脚本之间拼接完整流程。Pangrova Agent 要把这条流程产品化。

### 1.3 最新技术路线

1. 先定义跨语言客户端契约和真实集群测试；
2. 交付 Python 客户端；
3. 交付 Rust 客户端；
4. 用 Tauri 2 + React/TypeScript + Rust Core 构建桌面；
5. 桌面只通过 Rust 客户端访问 Pangrova；
6. 不引入 Java sidecar；
7. 不修改服务端运行时。

### 1.4 为什么先补客户端

Rust 桌面不能建立在一个未验证的协议实现上。先做 Python/Rust 客户端可以：

- 独立验证 HTTP 控制面和 Arrow Flight 数据面；
- 形成稳定的 DTO、错误模型和生命周期语义；
- 建立 Java/Python/Rust 行为一致性测试；
- 提前暴露认证、TLS、幂等、receipt recovery 和单消费者问题；
- 让桌面只负责 UI、策略、ResultOwner 和 Agent；
- 让客户端本身成为 Pangrova 生态的可复用产品。

### 1.5 第一版成功标准

- Python 能完成真实认证查询并返回 PyArrow RecordBatchReader；
- Rust 能完成真实认证查询并返回 Arrow RecordBatch stream；
- 两种客户端与 Java 客户端行为一致；
- 单消费者、幂等、取消、恢复和错误码有契约测试；
- Rust 桌面通过 Rust 客户端完成 UI → Coordinator → Worker → Flight → UI；
- 用户 5 分钟内完成第一条查询；
- 大结果导出不全量入内存；
- 凭证不离开 Keychain；
- 真实双 Worker E2E 通过。

---

## 2. 背景：为什么需要 Pangrova Agent

### 2.1 Pangrova 当前的产品表面

当前入口主要是：

- CLI SQL shell；
- JDBC driver；
- Java HTTP SDK；
- REST catalog API；
- 文档和示例。

仓库虽然有 `/ui` 路由和 `/api/queries`、`/api/workers`，但生产 classpath 下没有实际 Web UI 资源；现有 `webui/index.html` 只是测试 fixture。

### 2.2 用户今天典型的一天

1. 打开终端或 Java 程序；
2. 配置 Coordinator、认证、TLS、catalog、schema；
3. 用 CLI 或临时代码运行 `SHOW`、`DESCRIBE`、`SELECT`；
4. 得到 query ID 后手动查状态；
5. 等待结果；
6. 处理单次 Flight cursor；
7. 把结果复制到文件或临时脚本；
8. 慢查询时再查 audit/profile；
9. 把 SQL 发给同事，对方重新配置；
10. Agent 场景自己写 MCP server。

这条流程没有错误，但高频使用成本很高。

### 2.3 核心痛点

- 连接和 session 上下文重复配置；
- 对象发现效率低；
- 分布式查询状态不可见；
- 一次性 Flight 结果难以编排；
- 大结果导出需要写代码；
- 慢查询诊断链条不连续；
- 查询成果难以复用；
- Agent 接入缺少产品化控制；
- Python/Rust 用户缺少一等公民 SDK。

### 2.4 为什么是桌面产品

- 凭证进入系统 Keychain；
- 本地维护连接、历史和文件；
- 直接运行 MCP server；
- 无需厂商云账号；
- 对已有 Pangrova 集群非侵入式增强；
- 适合长时间、交互式查询工作。

### 2.5 为什么客户端先行

桌面不是协议适配层。桌面应该消费稳定 SDK，而不是在 UI 代码里处理：

- HTTP DTO；
- owner route；
- receipt recovery；
- Arrow Flight ticket；
- TLS/mTLS；
- 幂等；
- 错误分类。

先补客户端可以把这些问题一次性解决，并服务 Python 自动化、Rust 工具和桌面三个消费者。

---

## 3. 目标用户与任务

| 用户 | 主要目标 | 当前阻力 | 产品价值 |
|---|---|---|---|
| Pangrova 评估者 | 快速验证 SQL/connector | 配置 CLI/JDBC | 5 分钟首查询 |
| 数据工程师 | 查表、写 SQL、导出 | 多工具切换 | 连续工作流 |
| 分析工程师 | 探索、保存、做指标 | 元数据和复用难 | 对象树、Dashboard |
| 平台工程师/DBA | 排查分布式查询 | 状态/Profile 分散 | 生命周期和诊断 |
| Python 用户 | 编程访问 Arrow 结果 | 缺少官方 SDK | PyArrow 流式客户端 |
| Rust 用户 | 高性能集成 | 缺少官方 SDK | 原生 Rust 客户端 |
| Agent 用户 | 让 Agent 查湖仓 | 凭证和权限风险 | 本地 MCP、只读角色 |

核心 JTBD：

- 帮我在不知道数据位置时找到表；
- 让我快速提交 SQL 并看到真实状态；
- 结果很大时让我安全浏览和导出；
- 查询慢时告诉我时间花在哪里；
- 让我复用 SQL 和看板；
- 使用 Agent 时不要直接交出数据库凭证；
- 断线时不要让我误以为查询没发生。

---

## 4. 核心场景

### 4.1 场景一：第一次评估 Pangrova

背景：工程师刚拿到测试集群地址。

现状：需要读 quickstart、启动 CLI、处理连接和 catalog。

目标流程：

1. 打开应用；
2. 新建连接；
3. 输入 URL、认证和 TLS；
4. Test Connection 显示 DNS/TCP/TLS/Auth/Health；
5. 输入已知 catalog/schema；
6. 加载 schema/table；
7. 运行示例 SQL；
8. 看到流式结果。

验收：5 分钟内首查询；不改服务端；不写临时 Java 程序。

### 4.2 场景二：Python 自动化取数

背景：数据工程师需要把 Pangrova 查询结果直接送入 pandas、Polars 或 PyTorch。

现状：自己写 HTTP/Flight 脚本，处理状态和 cursor。

目标流程：

1. `pip install pangrova-client`；
2. 创建 client；
3. 提交 SQL；
4. 等待结果；
5. 获得 PyArrow RecordBatchReader；
6. 流式处理 batch；
7. 取消或关闭。

验收：类型保真；不把全结果读进 Python List；支持同步和异步入口。

### 4.3 场景三：Rust 服务集成

背景：Rust 应用需要查询 Pangrova 并处理 Arrow 数据。

现状：没有 Rust SDK，只能封装 Java sidecar 或自己实现协议。

目标流程：

1. Cargo 依赖 `pangrova-client`；
2. 配置 endpoint、认证和 TLS；
3. async submit；
4. await status；
5. 获取 `RecordBatch` stream；
6. cancel/drop；
7. 统一错误处理。

验收：无 JVM；Tokio；Arrow Flight；稳定幂等；真实集群契约测试。

### 4.4 场景四：日常湖仓探索

目标流程：选择连接 → 展开 catalog/schema → 打开 table → 查看结构 → 插入限定名 → 运行 SQL → 保存查询。

产品行为：

- SQL `SHOW SCHEMAS/TABLES`；
- `SELECT * ... LIMIT 0` 获取列；
- 元数据缓存；
- 表预览是真实查询；
- 无 ORDER BY 标记无序。

验收：无权对象不可见；切换上下文不丢草稿；预览可独立取消。

### 4.5 场景五：排队、运行和取消

目标流程：Run → Accepted/Queued → Planning → Scheduling → Running → ResultStreaming → Finished。

产品行为：

- 状态机驱动 UI；
- Cancel 后显示 Cancelling；
- 等待 drained/terminal；
- STREAM 在 Running/Finishing 可读；
- 不显示无限 spinner。

验收：状态与真实服务端一致；CANCEL_ACCEPTED 不误报完成。

### 4.6 场景六：导出大结果

目标流程：Export → 选择 Arrow IPC/Parquet/JSONL/CSV → 同一 ResultOwner 流式写入 → 进度/取消 → 原子提交。

验收：

- 100 万行导出不全量入堆；
- 重复点击不重复打开 cursor；
- Arrow IPC 保留 schema/extension；
- CSV 防公式注入；
- 取消后无半成品冒充成功。

### 4.7 场景七：排查慢查询

目标流程：查询完成 → Profile → wall/CPU → rows → memory/spill/shuffle → attempts/execution graph → 保存 SQL。

验收：只能看自己的 profile；数据缺失显示 unavailable；不编造 examined rows。

### 4.8 场景八：生产环境保护

目标流程：Production 标识 → 第一版只读 → 后续写确认 → 服务端 RBAC 再授权 → query ID 审计。

验收：绕过客户端仍受服务端 RBAC；本地审批不冒充服务端授权。

### 4.9 场景九：Agent 查询

目标流程：专门只读连接 → 启用 MCP → 设置 allowlist/cap/redaction → Agent 调工具 → 审计 → app 关闭停止。

验收：未认证/错误 Origin/超限拒绝；Show in App 不返回行；无写工具；prompt injection 不改变 policy。

### 4.10 场景十：Dashboard 分享

目标流程：查询创建 widget → 保存 `.dashboard.json` → Git → 同事映射 connection alias → 独立刷新。

验收：无凭证；确定性 diff；只读角色；单 widget 失败不阻塞全部。

### 4.11 场景十一：断线、超时和重启

目标流程：submit 超时 → OutcomeUnknown → 不自动重提 → 用户明确选择新查询 → 重启恢复 receipt 控制状态。

验收：不重复写；不自动重新执行；已消费结果不伪装恢复。

---

## 5. 问题定义与根因

### 5.1 问题不是缺少 SQL 输入框

只做编辑器仍不能解决元数据、状态、结果、导出、Profile、权限和 Agent。

### 5.2 问题不是 Pangrova 没有 API

核心 API 已存在。问题是 API 面向开发者，缺少应用层编排和产品体验。

### 5.3 控制面与数据面分离

HTTP 负责 submit/state/cancel/recovery；Arrow Flight 负责结果。客户端和桌面必须同时处理两条链路。

### 5.4 结果是短暂的

Flight ticket 有生命周期，cursor claim 后不可回放。必须建立唯一 ResultOwner。

### 5.5 元数据 API 与授权模型不一致

REST catalog 使用固定服务身份；SQL SHOW 有部分权限缺口。桌面不能假设“能列出就有权看”。

### 5.6 跨语言契约尚未统一

Java 已有完整语义，但 Python/Rust 还没有。若桌面先自行实现 Rust 协议，会形成第二套真相。

### 5.7 Agent 是新信任边界

Agent 可能读取并外发数据、被 prompt injection 影响、批量调用工具、请求超范围字段。不能简单等于开放 SQL。

### 5.8 非问题

第一版不解决：

- 引擎性能；
- Worker 调度；
- connector 写入能力；
- 服务端多租户管理；
- 数据治理平台；
- 全自动 NL2SQL。

---

## 6. 产品设计思考

### 6.1 SQL 优先

目标用户以 SQL 为主要表达方式。第一版把资源投入编写、补全、状态、结果和诊断，不做不完整的拖拽 Query Builder。

### 6.2 第一版只读

先验证连接、元数据、状态、结果、导出和恢复。写操作引入审批、影响评估、幂等和 connector capability，后置。

### 6.3 不做单元格直改

Pangrova DML 是分布式规划、Worker 执行和 fenced commit。结果集不是稳定行身份，直改会产生错误安全感。

### 6.4 不改服务端

- 复用现有 API；
- 元数据通过 SQL；
- Profile 通过客户端 HTTP adapter；
- 无法可靠实现的能力降级；
- 不用客户端模拟服务端安全。

### 6.5 为什么先 Python 再 Rust

Python 验证高层 API、PyArrow 集成和真实类型；Rust 验证底层协议、Tokio、Arrow Flight 和桌面所需性能。两者共享契约夹具，避免语义分叉。

### 6.6 为什么桌面用 Tauri + Rust

Rust 客户端完成后，桌面自然采用：

- Tauri 2 原生壳；
- Rust Core；
- React/TypeScript WebView；
- 直接调用 Rust SDK；
- Arrow IPC 二进制 Channel；
- rmcp 本地 MCP。

不再需要 Java sidecar，也不在 UI 层重写协议。

### 6.7 为什么唯一 ResultOwner

服务端只允许一个消费者。UI、导出、Dashboard widget、MCP Show-in-App 必须共享同一 query/result owner。

### 6.8 为什么现在可以承诺 Arrow IPC

Rust 客户端直接消费 Arrow Flight `RecordBatch`，保留 schema 和 extension type。桌面可以写 Arrow IPC；Parquet 在验证类型映射后开放。

### 6.9 为什么 MCP 后置

MCP 依赖稳定 client facade、QuerySupervisor、ResultOwner、policy、audit 和 Keychain。先补客户端可以避免协议、Agent 和 UI 问题混杂。

### 6.10 如何避免安全剧场

- 客户端 Read-only 不是授权；
- SQL 关键词分类不是授权；
- 本地 audit 不是合规日志；
- redaction 不是授权替代；
- 服务端 RBAC 是最终边界；
- 强只读使用服务端只读角色。

### 6.11 产品原则

1. 客户端是窗口，不是引擎；
2. 状态诚实；
3. 一个查询一个 ResultOwner；
4. 类型保真；
5. 安全默认关闭；
6. 不支持的能力明确禁用；
7. 本地优先；
8. 先闭环再扩展；
9. 不模拟服务端能力；
10. UI/MCP/Dashboard 共用同一核心。

---

## 7. 产品范围与优先级

### 7.1 P0：客户端

- Python sync/async client；
- Rust async client；
- HTTP control plane；
- Arrow Flight result stream；
- Basic/Bearer；
- TLS/mTLS；
- 稳定幂等；
- owner route/receipt recovery；
- cancel/drain；
- SQL metadata helper；
- Profile helper；
- 统一错误模型；
- 契约测试；
- PyPI/Crates.io 发布。

### 7.2 P1：只读桌面

- 连接；
- 对象树；
- SQL 编辑器；
- QuerySupervisor；
- ResultOwner；
- 状态/取消/恢复；
- 结果表格/JSON/详情；
- 保存/历史；
- Arrow IPC/Parquet/JSONL/CSV；
- Profile；
- Keychain。

### 7.3 P2：Dashboard

- `.dashboard.json`；
- widget；
- 图表；
- 刷新；
- Git；
- 只读角色。

### 7.4 P3：MCP Read

- rmcp；
- Blocked/Show in App/Read；
- schema/query/explain/profile；
- cap/redaction/audit；
- loopback/stdio；
- 安全测试。

### 7.5 后续

- 选定 DML；
- MCP Write；
- 团队策略；
- SSH；
- OAuth 浏览器流程；
- Windows/Linux。

### 7.6 非目标

- 服务端运行时改动；
- 嵌入引擎；
- MongoDB 文档编辑；
- JavaScript shell；
- Aggregation Pipeline；
- 结果集直改；
- 导入/迁移/同步；
- 集群管理；
- 内置模型；
- 多查询事务。

---

## 8. 用户体验设计

### 8.1 信息架构

- Workbench：连接、对象树、SQL、结果、Profile；
- Saved：命名查询、历史、文件；
- Dashboards；
- Agent：MCP、权限、审计；
- Settings/Diagnostics。

### 8.2 主窗口

```text
┌─────────────┬──────────────────────────────────────┬──────────────┐
│ Sidebar     │ Toolbar / Connection / Environment  │ Inspector     │
│             ├──────────────────────────────────────┤              │
│ Connections │ SQL Editor                           │ Table Schema  │
│ Catalogs    │                                      │ Query State   │
│ Schemas     ├──────────────────────────────────────┤ Profile       │
│ Tables      │ Results: Table / JSON / Row Detail  │ Agent Context │
│ Saved       ├──────────────────────────────────────┤              │
│ Dashboards  │ Status Bar                           │              │
│ Agent       │                                      │              │
└─────────────┴──────────────────────────────────────┴──────────────┘
```

### 8.3 连接

分组：基本信息、认证、网络。Test Connection 使用 stepper。密钥进入 Keychain，连接 JSON 只保存引用。

### 8.4 对象树

- catalog 用户配置；
- schema/table 按需加载；
- 局部错误不拖垮整树；
- 不支持全局搜索时不放假搜索框；
- 刷新显式触发。

### 8.5 编辑器

- 多 tab；
- 草稿恢复；
- 字段补全；
- Run/Cancel 常驻；
- 保存不触发执行；
- 历史重新运行是新查询；
- 不执行多语句 batch；
- session properties 独立配置。

### 8.6 结果

显示 result kind、rows read/retained、elapsed、truncated、query ID、export。

视图：Table、JSON、Row Detail、Error、Plan、Empty。

排序/筛选只作用于已保留预览，不伪装服务端全量操作。

### 8.7 Profile

与 query tab 绑定，保持 SQL/query ID 上下文。显示 attempts、timing、memory、I/O、execution graph。

### 8.8 导出

格式：Arrow IPC、Parquet、类型化 JSONL、CSV。

显示路径、覆盖策略、schema、权限、磁盘。流式进度和取消。失败不留下成功文件。

### 8.9 Dashboard

网格布局；编辑/运行态分离；每 widget 独立状态；Git 友好。

### 8.10 Agent

连接权限、MCP 配置、Activity/Audit。启用前提示数据可能进入 Agent 供应商。第一版无 Write 开关。

### 8.11 键盘与无障碍

运行、取消、焦点切换、视图切换、保存、历史、关闭 tab；VoiceOver 标签；状态不仅靠颜色。

---

## 9. Python 客户端设计

### 9.1 发布物

- PyPI 包：建议名 `pangrova-client`；
- 纯 Python 实现；
- 依赖 PyArrow；
- 支持 Python 3.10+；
- sync 与 async API；
- 类型标注和文档；
- 不上传 Rust 扩展，第一版避免构建复杂度。

### 9.2 核心 API

```python
from pangrova import Client, QueryWait

client = Client(
    coordinator="https://pangrova.example.com",
    catalog="iceberg",
    schema="analytics",
    auth=ClientAuth.bearer(token),
)

query = client.submit(
    "SELECT * FROM events LIMIT 100",
    idempotency_key="stable-request-id",
)

status = query.wait(QueryWait.RESULT_OR_TERMINAL)
if status.has_result:
    with query.stream() as reader:
        for batch in reader:
            ...
```

异步版本使用 `AsyncClient` 和 async iterator。

### 9.3 功能范围

- HTTP submit/state/cancel/recovery；
- 稳定 Idempotency-Key；
- Basic/Bearer；
- HTTPS trust；
- Flight TLS/mTLS；
- PyArrow Flight DoGet；
- RecordBatchReader；
- cancel/drop；
- SQL metadata helper；
- Profile helper；
- 统一错误类型；
- sync/async；
- 连接池和超时。

### 9.4 元数据

- `show_schemas(catalog)`；
- `show_tables(catalog, schema)`；
- `table_schema(catalog, schema, table)` 通过 `LIMIT 0`；
- 不封装 REST catalog；
- 不提供全局 catalog 枚举作为生产授权列表。

### 9.5 结果类型

直接返回 PyArrow RecordBatchReader，保留：

- int64/uint64；
- decimal128/256；
- timestamp/timezone；
- binary；
- list/map/struct；
- UUID；
- VECTOR extension 的明确映射或拒绝。

不把 Arrow 转成 pandas 作为默认，避免类型丢失。

### 9.6 幂等与未知状态

- 每个逻辑请求生成稳定 key；
- 网络超时进入 `SubmissionOutcomeUnknown`；
- 同一 key 重试返回同一 query；
- 10 分钟后不自动重试；
- 写操作默认不自动重试。

### 9.7 错误模型

- `AuthenticationError`；
- `AuthorizationError`；
- `QueryRejectedError`；
- `QueryFailedError`；
- `SubmissionOutcomeUnknown`；
- `ResultExpiredError`；
- `ResultAlreadyClaimedError`；
- `TransportError`；
- `TlsError`；
- `ProtocolError`。

错误保留服务端 error code、query ID、request ID，不泄露凭证。

### 9.8 测试

- 单元：DTO、状态机、重试、错误；
- 契约：与 Java 客户端相同 fixture；
- 集成：真实 Standalone/Cluster；
- 类型：Arrow schema round-trip；
- 取消：queued/running/streaming；
- 恢复：receipt；
- 安全：TLS/mTLS/RBAC；
- 打包：wheel 安装。

### 9.9 Python 验收

- `pip install` 后可运行；
- 真实 SELECT 返回 RecordBatchReader；
- 不读全量到 List；
- cancel/drain 正确；
- 类型保真；
- 与 Java/Rust 契约一致；
- 文档和示例完整。

---

## 10. Rust 客户端设计

### 10.1 发布物

- Crates.io：建议名 `pangrova-client`；
- async-first；
- Tokio；
- reqwest；
- tonic/arrow-flight；
- Arrow RecordBatch；
- serde DTO；
- feature flags：tls、mtls、native-roots；
- 无 JVM/Java sidecar。

### 10.2 核心 API

```rust
use pangrova_client::{Client, ClientConfig, WaitTarget};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = Client::new(ClientConfig {
        coordinator: "https://pangrova.example.com".into(),
        catalog: Some("iceberg".into()),
        schema: Some("analytics".into()),
        ..Default::default()
    }).await?;

    let query = client.submit(
        "SELECT * FROM events LIMIT 100",
        Default::default(),
        Some("stable-request-id".into()),
    ).await?;

    query.wait(WaitTarget::ResultOrTerminal).await?;
    let mut stream = query.stream().await?;
    while let Some(batch) = stream.try_next().await? {
        // RecordBatch
    }
    Ok(())
}
```

### 10.3 模块

```text
pangrova-client/
├── config/
├── auth/
├── tls/
├── http/
├── query/
├── flight/
├── metadata/
├── profile/
├── error/
└── tests/
```

### 10.4 功能范围

- HTTP control plane；
- 稳定幂等；
- owner route；
- receipt recovery；
- cancel/drain；
- Arrow Flight DoGet；
- RecordBatch stream；
- TLS/mTLS；
- SQL metadata helper；
- Profile helper；
- 多 endpoint；
- 超时和背压；
- 统一错误。

### 10.5 Flight 实现

- 使用 `arrow-flight` crate；
- ticket 作为 opaque bytes，不解码；
- `DoGet` stream；
- schema 从 Flight 获取；
- call cancellation 映射到 drop/cancel；
- per-batch idle timeout；
- allocator 上限；
- TLS roots 和 mTLS 独立配置。

### 10.6 错误模型

Rust 使用 typed error enum：

- `Unauthenticated`；
- `Forbidden`；
- `NotFound`；
- `IdempotencyConflict`；
- `SubmissionOutcomeUnknown`；
- `QueryFailed`；
- `ResultExpired`；
- `ResultAlreadyClaimed`；
- `Transport`；
- `Tls`；
- `Protocol`。

保留 source chain、query ID、request ID 和 retryable 标志。

### 10.7 测试

- Rust unit/property；
- 契约 fixture；
- 真实集群；
- TLS/mTLS；
- Arrow types；
- cancel；
- recovery；
- memory/backpressure；
- cargo package；
- docs test。

### 10.8 Rust 验收

- cargo 依赖可用；
- 无 JVM；
- 真实 SELECT 返回 RecordBatch；
- 与 Java/Python 行为一致；
- 单消费者语义清晰；
- drop/cancel 正确；
- 稳定幂等；
- macOS universal 构建通过；
- 文档和示例完整。

---

## 11. 跨语言客户端契约

### 11.1 共享契约来源

不改服务端源码，不手写三套猜测。以现有 Java DTO 和服务端行为为基线，建立：

- JSON fixtures；
- Arrow schema fixtures；
- error fixtures；
- state transition fixtures；
- OpenAPI-like 文档；
- 兼容矩阵。

### 11.2 控制面契约

- `POST /v1/query/submit`；
- `GET /v1/query/{id}/state`；
- `GET /v1/query/{id}/receipt-recovery`；
- `POST /v1/query/{id}/cancel`；
- `GET /v1/query/profile/{id}/json`；
- `GET /v1/health`；
- `GET /v1/server/info`。

### 11.3 请求契约

- SQL；
- session properties；
- Idempotency-Key；
- observer UUID；
- owner route ticket；
- auth header；
- TLS config。

### 11.4 响应契约

- query ID；
- canonical state；
- result disposition；
- result endpoint；
- column names，可为空；
- owner endpoint；
- error code/detail；
- drained；
- version。

### 11.5 结果契约

- 单消费者；
- 向前；
- claim 后不可回放；
- schema 从 Flight 获取；
- ticket opaque；
- retention 有限；
- drop 不等于服务端 cancel；
- cancel accepted 不等于 drained。

### 11.6 一致性测试

同一 SQL、同一集群、同一权限：

- Java/Python/Rust query ID 行为；
- state 序列；
- error code；
- Arrow schema；
- row values；
- cancel outcome；
- idempotency replay；
- recovery；
- TLS 失败。

### 11.7 版本策略

- client major/minor；
- server 最低版本；
- Arrow/Flight 协议版本；
- 兼容矩阵；
- 不自动降级；
- 新能力通过 capability discovery 或文档声明。

---

## 12. Rust 桌面架构

### 12.1 技术栈

- Tauri 2；
- Rust Core；
- React/TypeScript；
- `pangrova-client` Rust crate；
- Arrow IPC Channel；
- rmcp；
- macOS Keychain；
- 本地 SQLite；
- Tauri signing/notarization/updater。

### 12.2 架构图

```text
Pangrova Agent.app
├── WKWebView
│   └── React UI
│       ├── Connection
│       ├── Explorer
│       ├── SQL Editor
│       ├── Result Grid
│       ├── Profile
│       ├── Export
│       ├── Dashboard
│       └── Agent
├── Tauri Rust Core
│   ├── Pangrova Rust Client
│   ├── QuerySupervisor
│   ├── ResultOwner
│   ├── MetadataProvider
│   ├── ExportWriter
│   ├── PolicyEngine
│   ├── Keychain
│   └── LocalStore
├── MCP Host
│   └── rmcp Server
└── Pangrova Cluster
    ├── HTTPS control plane
    └── Arrow Flight result plane
```

### 12.3 项目结构

```text
pangrova-agent/
├── src/                         # React UI
├── src-tauri/
│   ├── src/
│   │   ├── client/              # Rust client facade
│   │   ├── query/               # QuerySupervisor
│   │   ├── result/              # ResultOwner
│   │   ├── metadata/
│   │   ├── export/
│   │   ├── policy/
│   │   ├── storage/
│   │   ├── dashboard/
│   │   └── mcp/
│   ├── capabilities/
│   └── tauri.conf.json
├── contracts/
├── tests/
└── DESIGN.md
```

### 12.4 线程模型

- Tauri Core 管理全局状态；
- Tokio 执行 HTTP/Flight；
- ResultOwner 单 task 消费；
- Channel 发送 Arrow IPC `ArrayBuffer`；
- UI 不持有凭证；
- app 退出按 MCP → ResultOwner → client 顺序关闭。

### 12.5 IPC

- 控制命令使用 typed Tauri commands；
- 结果使用 `Channel<ArrayBuffer>`；
- Arrow IPC 帧包含 schema/batch/end/error；
- 应用层实现 credit/backpressure；
- 大结果不通过 JSON 数组传输；
- WebView 不直接访问 Keychain。

### 12.6 安全

- capabilities 最小化；
- CSP；
- 无 remote script；
- 无 generic shell command；
- 文件路径由 Rust 校验；
- MCP loopback/token；
- Keychain 只在 Core；
- 导出路径用户授权。

---

## 13. 详细技术设计

### 13.1 连接与凭证

连接保存 URL、endpoints、默认 catalog/schema、timezone/locale、auth type、TLS、environment、client read-only、Keychain refs。

Keychain 保存密码、Bearer token、私钥和私钥密码。

Test Connection 分阶段显示 DNS/TCP/TLS/Auth/Health。

### 13.2 元数据

- 用户配置 catalog；
- SHOW SCHEMAS/TABLES；
- LIMIT 0 获取列；
- 缓存 TTL；
- 局部刷新；
- 不做全局搜索；
- 权限错误不降级为空。

### 13.3 编辑器

- 多 tab；
- 草稿；
- 补全；
- 高亮；
- 基础格式化；
- Run/Cancel；
- 保存/历史；
- session properties；
- 不模拟 SET；
- 不执行多语句 batch。

### 13.4 QuerySupervisor

```text
Draft → Submitting → Accepted → Queued → Planning → Scheduling
      → Running → ResultStreaming → Finished

Submitting → OutcomeUnknown
Running → Cancelling → Cancelled
Any nonterminal → Failed
```

规则：

- Rust client 使用稳定幂等键；
- OutcomeUnknown 不直接重跑；
- RESULT_OR_TERMINAL；
- STREAM 在 Running/Finishing 可读；
- CANCEL_ACCEPTED 后继续观察；
- receipt 持久化；
- 恢复控制状态，不恢复已消费结果。

### 13.5 ResultOwner

- 唯一打开 Flight；
- 读取 Arrow schema；
- 单 task 消费 RecordBatch；
- 广播预览；
- 写入一个 export sink；
- 维护 retained window；
- 统计 rows/bytes/elapsed；
- 关闭清理。

预览：

- 默认保留 N 行/batch；
- 截断明确；
- 本地分页；
- 不重新查询；
- 内存上限。

导出：

- Arrow IPC/Parquet 直接写；
- JSONL/CSV；
- 可取消；
- 原子提交；
- 临时文件清理。

### 13.6 导出

| 格式 | 保真 | 用途 |
|---|---|---|
| Arrow IPC | 高，保留 schema/extension | 首选 |
| Parquet | 高，需类型映射验证 | 数据科学 |
| 类型化 JSONL | 高，schema sidecar | 通用交换 |
| CSV | 文本级 | Excel/简单消费 |

CSV 默认 formula protection，不宣称无损。

### 13.7 Profile

Rust client 提供 `profile(query_id)`，内部调用 JSON Profile endpoint。桌面展示 attempts、timing、memory、I/O、execution graph。不依赖 SVG flame graph。

### 13.8 写操作

第一版关闭。后续选定 INSERT/UPDATE/DELETE，完整 SQL 确认，Production 每次确认，影响未知显示未知，审批绑定 SQL hash/connection/principal/expiry，服务端 RBAC 最终授权。DDL/MERGE/OVERWRITE 后置。

### 13.9 Dashboard

- `.dashboard.json`；
- connection alias；
- 无凭证；
- 稳定 ID/排序；
- 无时间戳；
- 静态 SQL；
- 独立 widget query；
- 只读角色；
- 不可信导入。

### 13.10 MCP

- rmcp；
- 默认关闭；
- stdio 或 loopback HTTP；
- 随机端口；
- 每轮 token；
- Host/Origin；
- Blocked/Show in App/Read；
- schema/query/explain/profile；
- cap/redaction/audit；
- 无写工具；
- 数据不可信。

### 13.11 核心数据模型

```rust
struct ConnectionSpec {
    id: ConnectionId,
    display_name: String,
    coordinator_urls: Vec<String>,
    default_catalog: Option<String>,
    default_schema: Option<String>,
    auth_type: AuthType,
    control_tls: ControlTlsConfig,
    result_tls: ResultTlsConfig,
    environment: Environment,
    client_read_only: bool,
    keychain_refs: KeychainRefs,
}

struct QueryHandle {
    local_request_id: String,
    connection_id: ConnectionId,
    sql: String,
    session_properties: HashMap<String, String>,
    receipt: Option<SubmitQueryResponse>,
    state: QueryState,
    result_state: ResultState,
}

struct ResultSummary {
    kind: ResultKind,
    schema: SchemaRef,
    rows_read: u64,
    rows_retained: u64,
    preview_truncated: bool,
    elapsed: Duration,
    error: Option<ErrorDetail>,
}

struct AgentPolicy {
    connection_id: ConnectionId,
    access: AgentAccess,
    allowed_catalogs: HashSet<String>,
    allowed_schemas: HashSet<String>,
    max_rows: u64,
    max_bytes: u64,
    timeout: Duration,
    redacted_field_patterns: Vec<String>,
}
```

---

## 14. 安全与隐私

### 14.1 边界

- 服务端 RBAC 最终授权；
- 客户端策略防误操作和限制 Agent；
- Keychain 保存凭证；
- MCP token 只用于本地 server；
- 本地 audit 不是合规日志；
- redaction 不是授权替代。

### 14.2 威胁与措施

| 威胁 | 措施 |
|---|---|
| 误执行写 SQL | 第一版只读、Production、后续确认 |
| Agent 越权 | 只读角色、allowlist、cap |
| 凭证泄漏 | Keychain、日志脱敏、Core 私有 |
| MCP 未授权 | 默认关闭、loopback、token、Origin |
| 恶意 Dashboard | 只读角色、schema 校验、大小限制 |
| CSV 公式注入 | formula protection |
| Prompt injection | 数据不参与权限决策 |
| 临时文件泄漏 | 0600、清理、原子写入 |

### 14.3 隐私

- 无账号；
- 无分析追踪；
- 无广告；
- 诊断用户触发；
- 诊断包脱敏；
- MCP 数据可能进入 Agent 供应商；
- 本地 SQL/Dashboard 明文风险提示。

---

## 15. 客户端与桌面发布

### 15.1 Python

- PyPI wheel；
- Python 3.10+；
- PyArrow 版本矩阵；
- sdist；
- API 文档；
- 示例；
- changelog。

### 15.2 Rust

- Crates.io；
- semver；
- feature flags；
- docs.rs；
- 示例；
- MSRV；
- cargo package 验证；
- changelog。

### 15.3 桌面

- Tauri universal bundle；
- Developer ID；
- hardened runtime；
- notarization；
- DMG + SHA-256；
- 签名 updater；
- 干净机器安装/升级；
- Mac App Store 后置。

### 15.4 兼容矩阵

- Python client 版本；
- Rust client 版本；
- Java client 版本；
- Coordinator 最低/最高验证版本；
- Arrow/Flight 版本；
- 认证/TLS；
- connector；
- 已知限制。

---

## 16. 产品落地方案

### 16.1 滩头市场

- 已部署 Pangrova 的 Mac 团队；
- 每天运行 SQL 的数据工程师；
- 排查分布式查询的平台工程师；
- Python/Rust 生态早期用户。

### 16.2 Onboarding

1. 欢迎页说明本地优先；
2. New Connection；
3. Test Connection；
4. 输入 catalog/schema；
5. 示例 SQL；
6. 首查询；
7. 保存；
8. 可选 Agent。

### 16.3 示例

- Standalone；
- SELECT；
- SHOW；
- LIMIT 0；
- EXPLAIN；
- Profile；
- 导出；
- Python/Rust 代码。

示例数据标记 sample。

### 16.4 分发

第一阶段：GitHub Releases、Pangrova 文档、官网、博客、演示、早期用户。

第二阶段：Mac App Store、自动更新、本地化、团队模板。

### 16.5 指标

| 指标 | 目标 |
|---|---|
| 首查询时间 | 中位数 < 5 分钟 |
| Python/Rust 安装成功率 | 可诊断 |
| 契约一致率 | 100% 定义用例 |
| 查询状态可见率 | 所有非终态 |
| 导出完成率 | 失败有原因 |
| Profile 使用率 | 验证诊断价值 |
| MCP 启用率 | 验证 Agent 场景 |
| 凭证事件 | 0 |
| 越权事件 | 0 |

### 16.6 反馈

- 诊断包；
- GitHub issue；
- 用户访谈；
- 发布说明；
- roadmap；
- E2E 报告；
- 能力矩阵。

### 16.7 商业模式

核心客户端和桌面建议免费/开源。后续收费点：团队策略、集中审计、SSO、云同步、定时刷新、企业支持。基础安全能力不作为付费墙。

---

## 17. 实施路线图

### C0：跨语言契约

时间：1 周。

- 基线 Java DTO；
- JSON/Arrow/error/state fixtures；
- 真实集群测试计划；
- 版本矩阵；
- API 文档。

退出：Python/Rust 实现有唯一可验证契约。

### C1：Python 客户端

时间：4–6 周。

- sync/async；
- HTTP/Flight；
- auth/TLS；
- idempotency/recovery/cancel；
- metadata/profile；
- RecordBatchReader；
- 测试/文档/wheel。

退出：真实集群契约通过，PyPI 候选包可安装。

### C2：Rust 客户端

时间：5–7 周。

- Tokio/reqwest/arrow-flight；
- DTO/error；
- idempotency/recovery/cancel；
- RecordBatch stream；
- TLS/mTLS；
- metadata/profile；
- 测试/文档/crate。

退出：真实集群契约通过，cargo 包可发布，macOS universal 构建通过。

C1/C2 在 C0 后可部分并行。

### C3：客户端发布与兼容加固

时间：2 周。

- PyPI/Crates.io；
- Java/Python/Rust 一致性报告；
- 示例；
- 兼容矩阵；
- 安全审计。

退出：三个客户端共享同一行为基线。

### D0：Rust 桌面垂直切片

时间：2 周。

- Tauri 骨架；
- Rust client 接入；
- Keychain；
- 一条 SELECT；
- Arrow Channel；
- cancel；
- 最小导出；
- macOS 包。

退出：不改服务端完成 UI → Rust client → Coordinator → Worker → Flight → UI。

### D1：只读 Alpha

时间：6–8 周。

- 连接；
- 对象树；
- 编辑器；
- QuerySupervisor；
- ResultOwner；
- 结果；
- 保存/历史；
- 导出；
- Profile；
- 错误恢复。

退出：双 Worker E2E、元数据无越权、100 万行导出、类型保真。

### D2：体验与诊断加固

时间：3–4 周。

- execution graph；
- tabs/草稿；
- 列布局；
- 格式化；
- 无障碍；
- 性能；
- 诊断包。

### D3：Dashboard

时间：4 周。

- 文件；
- widget；
- 图表；
- 刷新；
- Git；
- 只读角色。

### D4：MCP Read

时间：4–6 周。

- rmcp；
- stdio/loopback；
- schema/query/explain/profile；
- Show in App；
- policy/redaction/audit；
- 安全测试。

### D5：发布

时间：4 周。

- 签名/公证；
- updater；
- 干净机器；
- 文档/网站；
- 兼容矩阵；
- E2E/性能报告。

总体：客户端约 8–12 周，桌面约 20–28 周；并行后 6–9 个月。建议 3–4 人团队。

---

## 18. 测试与验收

### 18.1 Python

- DTO/state/retry/error；
- PyArrow Flight；
- RecordBatchReader；
- TLS/mTLS；
- cancel；
- recovery；
- 类型；
- wheel。

### 18.2 Rust

- unit/property；
- arrow-flight；
- serde；
- error；
- TLS/mTLS；
- cancel；
- recovery；
- memory/backpressure；
- cargo package/docs。

### 18.3 跨语言

同一集群、SQL、权限：

- query ID；
- state；
- error；
- schema；
- row values；
- cancel；
- idempotency；
- recovery；
- TLS。

### 18.4 桌面 E2E

- Standalone；
- 双 Worker；
- 真实 Native；
- connector；
- PostgreSQL；
- RBAC；
- 故障注入。

覆盖：

- UI → Rust client → HTTP → Worker → Flight → UI；
- Running/Finishing；
- cancel/drain；
- 重启；
- 单结果流；
- 导出共享；
- 权限；
- Profile；
- 断线。

### 18.5 MCP

- 未认证；
- Origin；
- Blocked；
- Show in App；
- cap；
- redaction canary；
- 无写工具；
- app 关闭；
- audit；
- prompt injection。

### 18.6 性能

- Python/Rust 流式吞吐；
- 桌面冷启动；
- 1000 行首屏；
- 100 万行导出；
- 内存/磁盘上限；
- UI 不阻塞。

### 18.7 发布

- wheel/crate；
- universal app；
- 签名/公证；
- 安装/升级；
- 文档；
- E2E；
- 性能报告。

---

## 19. 场景到验收追溯矩阵

| 场景 | 问题 | 能力 | 支撑 | 验收 |
|---|---|---|---|---|
| 首次评估 | 配置成本 | 引导连接 | health/client | 5 分钟 |
| Python 取数 | 无 SDK | Python RecordBatchReader | PyArrow Flight | 流式类型保真 |
| Rust 集成 | 无 SDK | Rust RecordBatch | arrow-flight | 无 JVM、契约通过 |
| 日常探索 | 元数据难 | 对象树 | SQL SHOW/LIMIT 0 | 无越权 |
| 排队/运行 | 状态不透明 | 状态机 | await/cancel | drained 正确 |
| 大结果导出 | 内存/一次性流 | ResultOwner | Arrow stream | 100 万行 |
| 慢查询 | 诊断分散 | Profile | JSON adapter | graph/timing |
| 生产保护 | 误写 | 只读/确认 | 客户端 + RBAC | 绕过仍受 RBAC |
| Agent | 凭证/权限 | MCP | rmcp/client facade | 未授权/超限拒绝 |
| Dashboard | 成果难复用 | 本地 JSON | widget query | 无凭证/diff |
| 断线 | 重复提交 | OutcomeUnknown | idempotency/recovery | 不重复 |

---

## 20. 风险与未决问题

### 20.1 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| Python/Rust Flight 互通 | 客户端延期 | C0 真实 spike |
| Arrow 类型映射差异 | 数据丢失 | 跨语言 schema fixtures |
| 单结果流多消费者 | 数据丢失 | ResultOwner |
| REST catalog 权限 | 越权 | SQL 元数据 |
| 客户端 SQL 分类 | 安全风险 | 不作授权，只读角色 |
| Tauri 大表格性能 | 体验差 | 早期 benchmark、虚拟化 |
| MCP 数据外发 | 隐私 | 默认关闭、提示、最小权限 |
| 本地 audit 篡改 | 合规误判 | 明确定位个人工具 |
| 发布工具缺失 | 无法分发 | C3 发布专项 |
| 范围膨胀 | 延期 | 客户端先行、分期 |

### 20.2 待确认

1. 产品名称；
2. Python 包名和 Rust crate 名；
3. 客户端是否先发布到公开仓库；
4. Python sync/async 是否同时首发；
5. Rust MSRV 和 Arrow 版本；
6. 是否支持 Intel universal；
7. MCP 是否强制只读角色；
8. Dashboard 是否强制只读角色；
9. Apple Developer 基础设施；
10. 第一批种子用户。

---

## 21. 设计修正记录

| 旧方案 | 当前结论 | 原因 |
|---|---|---|
| 桌面直接依赖 Java client | 取消 | 用户要求先补 Python/Rust |
| Compose Desktop | 取消 | 改为 Rust 方案 |
| Tauri + Rust 自写协议 | 取消 | 先交付正式 Rust client |
| Java sidecar | 取消 | 不需要 |
| 第一版仅 JSONL/CSV | 扩展 | Rust 可直接写 Arrow IPC/Parquet |
| Java MCP SDK | 取消 | 使用 rmcp |
| 修改服务端 | 取消 | 运行时零改动 |
| REST catalog 对象树 | 取消 | SQL SHOW + LIMIT 0 |
| 自动重试 submit | 默认禁止 | 稳定幂等 + 未知状态 |
| 分页重新执行 SQL | 禁止 | 单消费者 |
| MCP Write v1 | 后置 | 无服务端审批/审计契约 |

---

## 22. 参考与代码证据

### Pangrova 代码

- `pangrova-client/pangrova-client-http/src/main/java/org/pangrova/client/http/PangrovaRestClient.java`
- `pangrova-client/pangrova-client-http/src/main/java/org/pangrova/client/http/QueryExecution.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/ResultCursor.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/FlightResultFetcher.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/ColumnDescriptor.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/ArrowBatchDecoder.java`
- `pangrova-server/pangrova-server-coordinator/src/main/java/org/pangrova/server/coordinator/http/endpoint/QueryResource.java`
- `pangrova-server/pangrova-server-coordinator/src/main/java/org/pangrova/server/coordinator/http/endpoint/catalog/CatalogRestOperations.java`
- `pangrova-coordination/pangrova-coordination-control/src/main/java/org/pangrova/coordinator/query/statement/ShowDescribeExecutor.java`
- `pangrova-query/src/main/java/org/pangrova/query/profiling/QueryProfileService.java`
- `pangrova-query/src/main/java/org/pangrova/query/api/journal/QueryAcceptance.java`
- `pangrova-worker/src/main/java/org/pangrova/worker/result/ResultReadTickets.java`
- `docs/getting-started/roadmap.md`
- `docs/indexing/index-ddl.md`
- `docs/sql-reference/session.md`
- `docs/getting-started/connectors/index.md`

### 外部参考

- Tallhorn 首页：https://tallhorn.app/
- Tallhorn AI/MCP：https://tallhorn.app/features/ai-agents/
- Tallhorn Dashboard：https://tallhorn.app/features/dashboards/
- PyArrow Flight：https://arrow.apache.org/docs/python/flight.html
- Arrow Flight Rust：https://docs.rs/arrow-flight/latest/arrow_flight/
- Tauri 2：https://v2.tauri.app/
- Tauri Process Model：https://v2.tauri.app/concept/process-model/
- 官方 Rust MCP SDK：https://github.com/modelcontextprotocol/rust-sdk
- JDK Packaging Tool：https://openjdk.org/jeps/343
- Maven Central Search API，`org.pangrova` 查询：https://search.maven.org/solrsearch/select?q=g:%22org.pangrova%22&rows=50&wt=json
