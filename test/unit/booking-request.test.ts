import { describe, expect, it } from 'vitest';
import { prepareBooking, type BookingInput } from '../../src/adapters/http/booking-request.js';

// Artificial UUIDs. Booking has a requested dealership and a separately trusted scope.
const body = Object.freeze({
  customerId: 'aaaaaaaa-aaaa-4bbb-8ccc-aaaaaaaaaaaa',
  vehicleId: 'bbbbbbbb-aaaa-4bbb-8ccc-bbbbbbbbbbbb',
  dealershipId: 'cccccccc-aaaa-4bbb-8ccc-cccccccccccc',
  serviceTypeId: 'dddddddd-aaaa-4bbb-8ccc-dddddddddddd',
  startAt: '2032-02-29T23:45:00.000Z',
});
const trusted = Object.freeze({ dealershipId: body.dealershipId, subjectId: 'fixture-A' });
const invalid = expect.objectContaining({ code: 'invalid_request', status: 400 });

function prepare(input: BookingInput) {
  return prepareBooking(input, trusted, 'sample-key');
}

describe('typed booking preparation', () => {
  const ids = Object.entries(body).filter(([name]) => name.endsWith('Id'));

  it('UUID canonicalizes every ID', () => {
    for (const [field, original] of ids) {
      expect(prepare({ ...body, [field]: original.toUpperCase() }).body).toEqual(body);
    }
  });

  it('UUID rejects malformed UUID text in each position', () => {
    for (const [field, original] of ids) {
      for (const bad of [
        '',
        original + '\n',
        original.replaceAll('-', ''),
        'g' + original.slice(1),
      ]) {
        expect(() => prepare({ ...body, [field]: bad })).toThrowError(invalid);
      }
    }
  });

  it('INSTANT normalizes equivalent instants across UTC day boundaries', () => {
    for (const startAt of [
      '2032-03-01T05:30:00+05:45',
      '2032-02-29t20:15:00.000000-03:30',
      '2032-02-29t23:45:00z',
      '2032-02-29T23:45:00-00:00',
    ]) {
      expect(prepare({ ...body, startAt }).body.startAt).toBe(body.startAt);
    }
    expect(prepare({ ...body, startAt: '0099-01-02T00:00:00+01:00' }).body.startAt).toBe(
      '0099-01-01T23:00:00.000Z',
    );
  });

  it('INSTANT rejects invalid dates, implicit zones and sub-minute instants', () => {
    for (const startAt of [
      '2031-02-29T12:00:00Z',
      '2100-02-29T12:00:00Z',
      '2032-04-31T00:00:00-05:00',
      '2032-01-00T00:00:00Z',
      '2032-13-01T00:00:00Z',
      '2032-03-01T24:00:00Z',
      '2032-03-01T04:60:00Z',
      '2032-03-01T04:00:01Z',
      '2032-03-01T04:00:00.00000001Z',
      '2032-03-01T04:00:00+24:00',
      '2032-03-01T04:00:00-01:60',
      '2032-03-01T04:00:00+0100',
      '2032-03-01T04:00:00',
      '2032-03-01T04:00Z',
      '2032-03-01',
      body.startAt + '\n',
      '9999-12-31T23:59:00-01:00',
    ]) {
      expect(() => prepare({ ...body, startAt }), startAt).toThrowError(invalid);
    }
  });

  it('KEY accepts and preserves 1–128 printable ASCII characters only', () => {
    const printable = Array.from({ length: 95 }, (_, index) =>
      String.fromCharCode(32 + index),
    ).join('');
    for (const key of [' ', printable, '~'.repeat(128), '  Mixed|CASE  ']) {
      expect(prepareBooking(body, trusted, key).namespace.key).toBe(key);
    }
    for (const key of ['', 'a'.repeat(129), '\x00', 'valid\n', 'a\tb', '\x7f', '\u0080', 'Ａ']) {
      expect(() => prepareBooking(body, trusted, key)).toThrowError(invalid);
    }
  });

  it('HASH has a stable operation-specific SHA-256 vector after reordering and normalization', () => {
    const reversed = Object.freeze({
      startAt: '2032-03-01T00:45:00+01:00',
      serviceTypeId: body.serviceTypeId.toUpperCase(),
      dealershipId: body.dealershipId.toUpperCase(),
      vehicleId: body.vehicleId.toUpperCase(),
      customerId: body.customerId.toUpperCase(),
    });
    const digest = '1fb21d0f0df61bdf4e08f823fe589a97b8510fe231e2072003590c6fba096fbd';
    expect(prepare(body).fingerprint).toBe(digest);
    expect(prepare(reversed)).toEqual(prepare(body));
  });

  it('HASH changes when any validated field changes, including swapped UUID roles', () => {
    const other = 'eeeeeeee-aaaa-4bbb-8ccc-eeeeeeeeeeee';
    const variants = [
      body,
      { ...body, customerId: other },
      { ...body, vehicleId: other },
      { ...body, dealershipId: other },
      { ...body, serviceTypeId: other },
      { ...body, startAt: '2032-02-29T23:46:00Z' },
      { ...body, vehicleId: body.customerId, customerId: body.vehicleId },
    ];
    const digests = variants.map(
      (input) =>
        prepareBooking(input, { ...trusted, dealershipId: input.dealershipId }, 'sample-key')
          .fingerprint,
    );
    expect(new Set(digests).size).toBe(variants.length);
  });

  it('SCOPE separates subject, tenant, operation and key from payload identity', () => {
    const a = prepareBooking(
      body,
      { ...trusted, dealershipId: trusted.dealershipId.toUpperCase() },
      'C',
    );
    expect(a.namespace).toEqual({
      dealershipId: body.dealershipId,
      subjectId: 'fixture-A',
      operation: 'book',
      key: 'C',
    });
    const b = prepareBooking(body, { ...trusted, subjectId: 'fixture-a' }, 'C');
    const c = prepareBooking(body, trusted, 'c');
    expect(b.namespace.subjectId).toBe('fixture-a');
    expect(c.namespace.key).toBe('c');
    expect([b.fingerprint, c.fingerprint]).toEqual([a.fingerprint, a.fingerprint]);
    expect(() =>
      prepareBooking(body, { ...trusted, dealershipId: body.customerId }, 'C'),
    ).toThrowError(expect.objectContaining({ code: 'tenant_mismatch', status: 403 }));
  });
});
