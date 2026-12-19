/**
 * 协议中心（主进程与渲染端共用）：唯一事实来源
 * 新增事件时同步维护：EventMap / EVENT_POLICY / ResponseMap（若需请求-响应）
 */

export const WINDOW_IDENTITIES = [
  'workbench',
  'dialer',
  'partner:auto',
] as const;

export type WindowIdentity = (typeof WINDOW_IDENTITIES)[number];

/** 业务域划分：用于路由归属校验与审计日志过滤 */
export const DOMAINS = ['cti', 'crm', 'ticket', 'risk'] as const;

export type Domain = (typeof DOMAINS)[number];

export const TARGETS = [...WINDOW_IDENTITIES, '*', 'main'] as const;

export type Target = (typeof TARGETS)[number];

type SourceIdentity = WindowIdentity | 'main';

/** 所有事件载荷契约；若事件属于请求/响应模式，此处定义请求体 */
export type EventMap = {
  OUTBOUND_DISPATCH: { tel: string };
  LOCK_CUSTOMER: { customerId: string };
  TICKET_ACCEPT: { ticketId: string };
  TICKET_DONE: { ticketId: string; by: string; ts?: number };
  RISK_CHECK: { customerId: string; amount: number };
};

export type EventType = keyof EventMap;

export type EventPolicyRule = {
  domain: Domain;
  sources?: readonly SourceIdentity[];
  targets?: readonly Target[];
};

/**
 * 事件级白名单：与 EventMap 保持严格一一对应
 * - 省略 sources 或 targets 表示不限制对应方向
 * - 请求/响应复用同一 type + replyTo，不单独定义 *_RESULT 事件
 */
export const EVENT_POLICY: Record<EventType, EventPolicyRule> = {
  OUTBOUND_DISPATCH: {
    domain: 'cti',
    sources: ['workbench'],
    targets: ['dialer'],
  },
  LOCK_CUSTOMER: {
    domain: 'crm',
    sources: ['workbench'],
    targets: ['main'],
  },
  TICKET_ACCEPT: {
    domain: 'ticket',
    sources: ['workbench'],
    targets: ['partner:auto'],
  },
  TICKET_DONE: {
    domain: 'ticket',
    sources: ['partner:auto'],
    targets: ['workbench'],
  },
  RISK_CHECK: {
    domain: 'risk',
    sources: ['workbench'],
    targets: ['main'],
  },
};

/** 与请求事件一一对应的响应载荷契约（响应复用原事件 type + replyTo） */
export type ResponseMap = {
  OUTBOUND_DISPATCH: { accepted: boolean; tel: string; at?: number };
  LOCK_CUSTOMER: { locked: boolean; customerId: string; ts?: number };
  TICKET_ACCEPT: { accepted: boolean; ticketId: string; at?: number };
  RISK_CHECK: { passed: boolean; score: number; amount: number; customerId?: string };
};

/** 需要等待回包的请求事件子集（键集与 ResponseMap 自动对齐） */
export type RequestMap = Pick<EventMap, keyof ResponseMap>;

export interface BusEvent<T = unknown, K extends string = string> {
  id: string;
  type: K;
  domain: Domain;
  source: string;
  /** 目标窗体 / 'main' / '*'（广播）；缺省时仅由主进程 handler 处理 */
  target?: Target;
  payload: T;
  ts: number;
  /** 响应消息指向原请求 id；请求/响应同 type + replyTo，无独立响应事件类型 */
  replyTo?: string;
}

/** 总线统一错误码：涵盖传输容量/超时与安全策略/路由校验两类失败 */
export type BusErrorCode =
  | 'timeout'
  | 'over_capacity'
  | 'duplicate_request'
  | 'invalid_event'
  | 'invalid_domain_type'
  | 'unauthorized_source'
  | 'unauthorized_reply'
  | 'reply_type_mismatch'
  | 'orphan_reply'
  | 'invalid_target'
  | 'unknown_sender'
  | 'internal_error';

/** 请求-响应统一结果（可辨识联合：按 ok 收窄 data 与 error） */
export type BusResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: BusErrorCode };

export interface BusAck {
  id: string;
  error?: BusErrorCode;
}

export type RequestOptions = {
  timeout?: number; // ms
};
