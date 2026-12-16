import type { BusErrorCode, BusResponse } from '../shared/protocol';
import { BusError } from './policy';

export type PendingRequestMeta = {
  type: string;
  /** 唯一允许回包的身份：窗口 identity 或 'main' */
  expectedResponder: string;
};

type PendingEntry = PendingRequestMeta & {
  resolve: (res: BusResponse<unknown>) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type RegisterErrorCode = Extract<
  BusErrorCode,
  'over_capacity' | 'duplicate_request' | 'invalid_event' | 'invalid_target'
>;

export type RegisterResult =
  | { ok: true }
  | { ok: false; error: RegisterErrorCode };

export type ResolveReplyInput = {
  replyTo: string | undefined;
  type: string;
  source: string;
  payload: unknown;
};

export function createRequestTracker(options: { capacity: number }) {
  const pending = new Map<string, PendingEntry>();

  function size() {
    return pending.size;
  }

  function disposePending(id: string, response: BusResponse<unknown>): boolean {
    const entry = pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve(response);
    return true;
  }

  function register<T = unknown>(
    id: string,
    timeout: number,
    resolve: (res: BusResponse<T>) => void,
    meta: PendingRequestMeta
  ): RegisterResult {
    if (pending.size >= options.capacity) {
      return { ok: false, error: 'over_capacity' };
    }
    if (pending.has(id)) {
      return { ok: false, error: 'duplicate_request' };
    }
    if (!meta.type || !meta.expectedResponder) {
      return { ok: false, error: 'invalid_event' };
    }
    if (meta.expectedResponder === '*') {
      return { ok: false, error: 'invalid_target' };
    }

    const timer = setTimeout(() => {
      disposePending(id, { ok: false, error: 'timeout' });
    }, timeout);

    pending.set(id, {
      resolve: resolve as (res: BusResponse<unknown>) => void,
      timer,
      type: meta.type,
      expectedResponder: meta.expectedResponder,
    });

    return { ok: true };
  }

  function resolveReply(input: ResolveReplyInput): boolean {
    const { replyTo, type, source, payload } = input;
    if (!replyTo || !pending.has(replyTo)) return false;

    const entry = pending.get(replyTo)!;
    // 有 pending 但回包不合法：抛错且不消费 pending，防止错配/伪造请求把合法槽位占掉
    if (entry.type !== type) {
      throw new BusError('reply_type_mismatch');
    }
    if (entry.expectedResponder !== source) {
      throw new BusError('unauthorized_reply');
    }

    disposePending(replyTo, { ok: true, data: payload });
    return true;
  }

  function failPending(id: string, error: BusErrorCode): boolean {
    return disposePending(id, { ok: false, error });
  }

  return { size, register, resolveReply, failPending };
}
