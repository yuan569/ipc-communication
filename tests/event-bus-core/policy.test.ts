import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSenderIdentity,
  BusError,
  toBusErrorCode,
  validateEvent,
} from '../../event-bus-core/policy';
import {
  DOMAINS,
  EVENT_POLICY,
  type BusEvent,
  type WindowIdentity,
} from '../../shared/protocol';

function createBaseEvent(): BusEvent {
  return {
    id: 'evt-1',
    type: 'LOCK_CUSTOMER',
    domain: 'crm',
    source: 'workbench',
    target: 'main',
    payload: { customerId: 'C-001' },
    ts: Date.now(),
  };
}

test('toBusErrorCode extracts BusError code and falls back to internal_error', () => {
  assert.equal(toBusErrorCode(new BusError('timeout')), 'timeout');
  assert.equal(toBusErrorCode(new BusError('unauthorized_reply')), 'unauthorized_reply');
  assert.equal(toBusErrorCode(new Error('unexpected')), 'internal_error');
  assert.equal(toBusErrorCode(undefined), 'internal_error');
});

test('assertSenderIdentity accepts matching sender and rejects unknown/spoofed sender', () => {
  const senderMap = new Map<number, WindowIdentity>([[101, 'workbench']]);

  assert.doesNotThrow(() => assertSenderIdentity(senderMap, 101, { source: 'workbench' }));

  assert.throws(
    () => assertSenderIdentity(senderMap, 999, { source: 'workbench' }),
    (err: unknown) => err instanceof BusError && err.code === 'unknown_sender'
  );

  assert.throws(
    () => assertSenderIdentity(senderMap, 101, { source: 'dialer' }),
    (err: unknown) => err instanceof BusError && err.code === 'unauthorized_source'
  );
});

test('EVENT_POLICY domains are all listed in DOMAINS', () => {
  const used = new Set(Object.values(EVENT_POLICY).map((rule) => rule.domain));
  for (const domain of used) {
    assert.ok((DOMAINS as readonly string[]).includes(domain), `missing domain: ${domain}`);
  }
});

test('validateEvent accepts valid event and rejects policy violations with BusError', () => {
  assert.doesNotThrow(() => validateEvent(createBaseEvent()));

  assert.throws(
    () => validateEvent({ ...createBaseEvent(), type: 'CREDIT_APPLY' }),
    (err: unknown) => err instanceof BusError && err.code === 'invalid_event'
  );

  assert.throws(
    () => validateEvent({ ...createBaseEvent(), type: 'TICKET_ACCEPT' }),
    (err: unknown) => err instanceof BusError && err.code === 'invalid_domain_type'
  );

  assert.throws(
    () => validateEvent({ ...createBaseEvent(), source: 'dialer' }),
    (err: unknown) => err instanceof BusError && err.code === 'unauthorized_source'
  );

  assert.throws(
    () => validateEvent({ ...createBaseEvent(), target: 'partner:auto' }),
    (err: unknown) => err instanceof BusError && err.code === 'invalid_target'
  );
});
