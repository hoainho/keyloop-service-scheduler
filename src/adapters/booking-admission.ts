import { BookingFailure } from '../application/booking.js';

// One gate per server. A queued request owns neither a global permit nor a database client.
export class BookingAdmission {
  private active = 0;
  private tenants = new Map<string, number>();
  private queue: { tenant: string; admit: () => void }[] = [];
  acquire(tenant: string, deadline: number): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const admit = () => {
        this.active++;
        this.tenants.set(tenant, (this.tenants.get(tenant) ?? 0) + 1);
        resolve(() => {
          this.active--;
          const count = this.tenants.get(tenant)! - 1;
          if (count) this.tenants.set(tenant, count);
          else this.tenants.delete(tenant);
          const next = this.queue.findIndex((entry) => (this.tenants.get(entry.tenant) ?? 0) < 2);
          if (next >= 0) this.queue.splice(next, 1)[0]!.admit();
        });
      };
      if (performance.now() >= deadline)
        return reject(new BookingFailure('dependency_unavailable'));
      if (this.active < 6 && (this.tenants.get(tenant) ?? 0) < 2) return admit();
      if (this.queue.length >= 20) return reject(new BookingFailure('dependency_unavailable'));
      const ticket = {
        tenant,
        admit: () => {
          clearTimeout(timer);
          admit();
        },
      };
      this.queue.push(ticket);
      const timer = setTimeout(() => {
        this.queue.splice(this.queue.indexOf(ticket), 1);
        reject(new BookingFailure('dependency_unavailable'));
      }, deadline - performance.now());
    });
  }
}
