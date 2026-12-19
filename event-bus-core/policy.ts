/**
 * 安全与路由策略校验（纯逻辑，可脱离 Electron 单测）
 */
import {
  EVENT_POLICY,
  type BusErrorCode,
  type BusEvent,
  type Target,
  type WindowIdentity,
} from '../shared/protocol';

/** 携带稳定 BusErrorCode 的业务异常，避免上层通过文本匹配猜测错误原因 */
export class BusError extends Error {
  constructor(
    public readonly code: BusErrorCode,
    message: string = code
  ) {
    super(message);
    this.name = 'BusError';
  }
}

/** 将未知异常归一化为稳定错误码，未识别异常统一收敛为 internal_error */
export function toBusErrorCode(err: unknown): BusErrorCode {
  return err instanceof BusError ? err.code : 'internal_error';
}

/**
 * 校验 IPC 发送方身份：由主进程根据 webContents.id 映射真实 identity
 * 必须在业务路由之前执行，防止渲染端伪造 event.source 冒充其他窗口
 */
export function assertSenderIdentity(
  senderIdentityByWebContentsId: Map<number, WindowIdentity>,
  senderId: number,
  event: Pick<BusEvent<unknown>, 'source'>
) {
  const actualSource = senderIdentityByWebContentsId.get(senderId);
  if (!actualSource) {
    throw new BusError('unknown_sender');
  }
  if (event.source !== actualSource) {
    throw new BusError('unauthorized_source', `unauthorized source: ${event.source}`);
  }
}

/**
 * 校验普通事件（非 replyTo 回包）的协议字段与 EVENT_POLICY 白名单
 * 注：合法回包走 requestTracker 的 expectedResponder 校验，不走本函数
 */
export function validateEvent(event: BusEvent) {
  if (!event || !event.id || !event.type || !event.domain || !event.source || !event.ts) {
    throw new BusError('invalid_event', 'invalid event shape');
  }

  const rule = (EVENT_POLICY as Record<
    string,
    { domain: string; sources?: readonly string[]; targets?: readonly Target[] }
  >)[event.type];

  if (!rule) {
    throw new BusError('invalid_event', `unknown event type: ${event.type}`);
  }
  if (rule.domain !== event.domain) {
    throw new BusError('invalid_domain_type', `event ${event.type} does not belong to domain ${event.domain}`);
  }
  if (rule.sources && !rule.sources.includes(event.source)) {
    throw new BusError('unauthorized_source', `source ${event.source} cannot emit ${event.type}`);
  }
  if (rule.targets && event.target && !rule.targets.includes(event.target)) {
    throw new BusError('invalid_target', `target ${String(event.target)} cannot receive ${event.type}`);
  }
}
