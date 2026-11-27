export function fixtureFlags(args, env) {
  if (
    !args.includes('--local-fixture') ||
    args.some((arg) => !['--local-fixture', '--negative-control', '--warmup-only'].includes(arg))
  )
    throw new Error('Explicit local fixture required');
  if (env.API_URL || env.K6_HOSTS || env.DOCKER_HOST || env.COMPOSE_FILE || env.DOCKER_CONTEXT)
    throw new Error('Local fixture target override refused');
  return { negative: args.includes('--negative-control') };
}
export function fixtureOrigin(owner, inspection, service = 'scheduler') {
  const labels = inspection.Config.Labels;
  if (
    !/^t8-[0-9a-f-]{36}$/.test(owner) ||
    labels['com.docker.compose.project'] !== owner ||
    labels['keyloop.owner'] !== owner ||
    labels['com.docker.compose.service'] !== service
  )
    throw new Error('Fixture identity mismatch');
  const bindings =
    inspection.NetworkSettings.Ports[service === 'scheduler' ? '3000/tcp' : '5432/tcp'];
  const port = bindings?.[0];
  if (
    bindings?.length !== 1 ||
    port.HostIp !== '127.0.0.1' ||
    !/^[1-9]\d{0,4}$/.test(port.HostPort) ||
    Number(port.HostPort) > 65535
  )
    throw new Error('Expected one loopback publication');
  return 'http://' + port.HostIp + ':' + port.HostPort;
}
