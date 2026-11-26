import { expect, it } from 'vitest';
import { BookingAdmission } from '../../src/application/booking-admission.js';

it('grants a dealership its queued writer permits in arrival order', async () => {
  const gate = new BookingAdmission();
  const deadline = performance.now() + 2000;
  const holders = [await gate.acquire('D1', deadline), await gate.acquire('D1', deadline)];
  const admitted: number[] = [];
  const queue = [1, 2, 3].map((request) =>
    gate.acquire('D1', deadline).then((release) => {
      admitted.push(request);
      release();
    }),
  );
  const other = await gate.acquire('D2', deadline);
  other();
  expect(admitted).toEqual([]);
  for (const release of holders) release();
  await Promise.all(queue);
  expect(admitted).toEqual([1, 2, 3]);
});
