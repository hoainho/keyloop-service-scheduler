import net from 'node:net';

interface Pair {
  readonly client: net.Socket;
  readonly upstream: net.Socket;
}

/**
 * Loopback TCP proxy owned by a test for the whole app/pool lifetime. The application URL
 * never changes; the upstream can be retargeted after a database restart, and data
 * forwarding can be stalled or severed to inject deterministic faults.
 */
export class TcpProxy {
  private readonly pairs = new Set<Pair>();
  private upstream: { host: string; port: number } | undefined;
  private stalled = false;

  private constructor(private readonly server: net.Server) {}

  static async start(upstream?: { host: string; port: number }): Promise<TcpProxy> {
    const server = net.createServer();
    const proxy = new TcpProxy(server);
    proxy.upstream = upstream;
    server.on('connection', (client) => proxy.accept(client));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    return proxy;
  }

  get port(): number {
    return (this.server.address() as net.AddressInfo).port;
  }

  get activeSockets(): number {
    return this.pairs.size;
  }

  setUpstream(host: string, port: number): void {
    this.upstream = { host, port };
  }

  /** Close every established connection (obsolete upstream sockets after a restart). */
  severAll(): void {
    for (const pair of [...this.pairs]) {
      pair.client.destroy();
      pair.upstream.destroy();
    }
  }

  stall(): void {
    if (this.stalled) return;
    this.stalled = true;
    for (const pair of this.pairs) this.unpipe(pair);
  }

  unstall(): void {
    if (!this.stalled) return;
    this.stalled = false;
    for (const pair of this.pairs) this.pipe(pair);
  }

  async close(): Promise<void> {
    this.severAll();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private accept(client: net.Socket): void {
    if (this.upstream === undefined) {
      client.destroy();
      return;
    }
    const upstream = net.connect(this.upstream.port, this.upstream.host);
    const pair: Pair = { client, upstream };
    this.pairs.add(pair);
    const drop = (): void => {
      client.destroy();
      upstream.destroy();
      this.pairs.delete(pair);
    };
    client.on('error', drop);
    upstream.on('error', drop);
    client.on('close', drop);
    upstream.on('close', drop);
    if (!this.stalled) this.pipe(pair);
  }

  private pipe(pair: Pair): void {
    pair.client.pipe(pair.upstream);
    pair.upstream.pipe(pair.client);
  }

  private unpipe(pair: Pair): void {
    pair.client.unpipe(pair.upstream);
    pair.upstream.unpipe(pair.client);
  }
}
