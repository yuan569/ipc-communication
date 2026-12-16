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

export class BusError extends Error {
  constructor(
    public readonly code: BusErrorCode,
    message: string = code
  ) {
    super(message);
    this.name = 'BusError';
  }
}

export function toBusErrorCode(err: unknown): BusErrorCode {
  return err instanceof BusError ? err.code : 'internal_error';
}

export function assertSenderIdentity(
  senderIdentityByWebContentsId: Map<number, WindowIdentity>,
  senderId: number,
  event: Pick<BusEvent<any>, 'source'>
) {
  const actualSource = senderIdentityByWebContentsId.get(senderId);
  if (!actualSource) {
    throw new BusError('unknown_sender');
  }
  if (event.source !== actualSource) {
    throw new BusError('unauthorized_source', `unauthorized source: ${event.source}`);
  }
}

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
