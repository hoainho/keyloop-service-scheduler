// All identifiers belong to this disposable catalog. Keep generation identical in Node and k6.
export function id(kind, tenant, n = 0) {
  return '0' + kind + '00000' + tenant + '-0000-4000-8000-' + String(n).padStart(12, '0');
}

export function booking(firstDay, iteration, race = false) {
  const tenant = race ? Math.floor(iteration / 10) % 2 : iteration % 2;
  const slot = race ? Math.floor(iteration / 20) : Math.floor(iteration / 2) % 480;
  const start = new Date(
    Date.parse(firstDay + 'T09:00:00Z') + Math.floor(slot / 16) * 86400000 + (slot % 16) * 1800000,
  );
  return {
    dealershipId: id(1, tenant),
    customerId: id(2, tenant),
    vehicleId: id(3, tenant, iteration),
    serviceTypeId: id(4, tenant),
    startAt: start.toISOString(),
  };
}
