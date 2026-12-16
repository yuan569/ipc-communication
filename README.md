# IPC Communication — Electron 多窗体 IPC 事件总线

基于 Electron 的**类型安全 IPC 事件总线**，支持单向发送（`emit`）与请求/响应（`request` / `respond`），定位为轻量、纯粹的多窗体桌面应用 IPC 骨架。

---

## 架构总览

```
Renderer（多窗体：workbench / dialer / partner:auto）
  └── createBusClient(identity)        emit / request / respond / on
        │
event-bus-client/
  ├── client.ts                        补齐 id/source/ts、按 type 分发订阅
  └── preload.js                       contextBridge → window.__bus（最小暴露面）
        │  IPC: bus:emit / bus:ack / bus:request / bus:event
        ▼
event-bus-core/（主进程总线）
  ├── bus.ts                           IPC 桥接 + emit/request 管线 + 定向/广播分发
  ├── policy.ts                        BusError + sender 身份校验 + EVENT_POLICY 路由校验
  ├── request-tracker.ts               pending 管理、回包授权（expectedResponder）、超时与容量保护
  └── audit.ts                         关键域（crm/risk/ticket）JSONL 审计日志
        ▲
shared/protocol.ts                     唯一事实来源：身份 / 域 / 路由白名单 / 载荷类型 / 错误码
        ▲
main-app/
  ├── main.ts                          初始化 bus、注册 handler、绑定 app 生命周期
  ├── windows.ts                       窗体配置与创建（contextIsolation + nodeIntegration:false）
  └── handlers.ts                      主进程业务 handler（LOCK_CUSTOMER / RISK_CHECK）
```

---

## 通信模式

1. **Fire-and-forget（`emit`）**：`Renderer ──bus:emit──▶ 主进程校验/审计/分发 ──▶ 目标 Renderer`（如 `TICKET_DONE`）。
2. **Request / Response（`request` + `respond`）**：
   - 响应与请求**同 `type`**，通过 `replyTo` 关联，不单设 `*_RESULT` 事件类型。
   - 仅原请求 `target`（`expectedResponder`）可合法回包，防止跨窗体劫持。
   - 无对应 pending 的 `replyTo` 抛出 `orphan_reply`，不会当作新事件投递。

---

## 事件协议（`shared/protocol.ts`）

| 事件类型 | Domain | 发起方 | 目标 | 模式 |
|---|---|---|---|---|
| `OUTBOUND_DISPATCH` | cti | workbench | dialer | Request/Response |
| `LOCK_CUSTOMER` | crm | workbench | main | Request/Response |
| `TICKET_ACCEPT` | ticket | workbench | partner:auto | Request/Response |
| `TICKET_DONE` | ticket | partner:auto | workbench | Fire-and-forget |
| `RISK_CHECK` | risk | workbench | main | Request/Response |

---

## 目录结构

```
.
├── main.ts                    # 主进程入口
├── main-app/
│   ├── windows.ts             # 窗体定义与创建
│   └── handlers.ts            # LOCK_CUSTOMER / RISK_CHECK
├── event-bus-core/
│   ├── index.ts
│   ├── bus.ts                 # 总线核心与 IPC 桥接
│   ├── policy.ts              # 身份校验、路由白名单与 BusError
│   ├── request-tracker.ts     # pending / 回包授权 / 超时 / 容量上限
│   └── audit.ts               # 关键域异步审计日志
├── event-bus-client/
│   ├── index.ts
│   ├── client.ts              # 渲染端 SDK（zero runtime deps）
│   └── preload.js             # contextBridge 最小运输层
├── shared/
│   └── protocol.ts            # 唯一协议与类型定义中心
├── renderer/                  # 静态页面示例（workbench / dialer / partner:auto）
└── tests/event-bus-core/      # 核心纯逻辑单测
```

---

## 快速开始

```bash
npm install
npm start          # 编译 ts + umd 后启动 Electron
npm test           # 运行核心单测
```

## 新增业务事件 / 窗体

1. **`shared/protocol.ts`**：更新 `WINDOW_IDENTITIES`、`EVENT_POLICY`、`EventMap`、`RequestMap`、`ResponseMap`。
2. **`main-app/windows.ts`**：在 `WINDOW_SPECS` 注册新窗体，并在 `renderer/` 下添加页面。
3. **`main-app/handlers.ts`**：若目标为 `main`，补充对应 handler。
