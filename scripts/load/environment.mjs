import { cpus, freemem, loadavg, totalmem } from 'node:os';
export async function environment({
  owner,
  tool,
  pgService,
  app,
  db,
  bin,
  docker,
  catalog,
  race,
  negative,
}) {
  return {
    owner,
    head: tool('git', ['rev-parse', 'HEAD']),
    database: pgService,
    app,
    node: process.version,
    postgres: (await db.query('select version()')).rows[0].version,
    k6: tool(bin, ['version']),
    os: tool('sw_vers', []),
    arch: process.arch,
    cpu: cpus()[0].model,
    cores: cpus().length,
    ram: totalmem(),
    docker: docker(['info', '--format', '{{.ServerVersion}} {{.NCPU}} CPUs {{.MemTotal}} bytes']),
    firstDate: catalog.firstDay,
    timezone: 'UTC',
    days: 30,
    tenants: 2,
    pairsPerTenant: race ? 1 : 20,
    minutes: 30,
    slots: race ? 960 : 19200,
    seed: 'catalog.mjs deterministic sequential UUIDs; t8-subject-i assigned tenant i % 2',
    subjects: 100,
    telemetry: 'metrics enabled, traces disabled, warn logging',
    pools: { application: 10, readiness: 1 },
    negative,
  };
}
export function headroom(tool, docker) {
  return {
    at: new Date().toISOString(),
    freeBytes: freemem(),
    loadAverage: loadavg(),
    cpu: tool('top', ['-l', '1', '-n', '0'])
      .split('\n')
      .find((line) => line.startsWith('CPU usage:')),
    containers: docker(['stats', '--no-stream', '--format', '{{.CPUPerc}} {{.MemUsage}}']).split(
      '\n',
    ),
  };
}
