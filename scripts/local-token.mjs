// Explicit development CLI. The HTTP process receives the public PEM only.
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { SignJWT, importPKCS8 } from 'jose';
const command = process.argv[2];
if (command === 'init') {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync('.env.demo-private.key', privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    flag: 'wx',
    mode: 0o600,
  });
  console.log('Created the local synthetic signing key.');
} else if (command === 'public') {
  process.stdout.write(
    createPublicKey(readFileSync('.env.demo-private.key')).export({ type: 'spki', format: 'pem' }),
  );
} else if (command === 'token' && !process.stdout.isTTY) {
  const key = await importPKCS8(readFileSync('.env.demo-private.key', 'utf8'), 'RS256');
  const jwt = await new SignJWT({ dealershipId: 'd1000000-0000-0000-0000-000000000001' })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject('local-demo-advisor')
    .setIssuer('keyloop-local-demo')
    .setAudience('keyloop-scheduler')
    .setNotBefore('0s')
    .setExpirationTime('5m')
    .sign(key);
  process.stdout.write(jwt);
} else
  throw new Error('Use init, public, or capture token into a local client environment variable');
