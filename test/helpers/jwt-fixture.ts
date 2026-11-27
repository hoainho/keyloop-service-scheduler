import { generateKeyPairSync, sign } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const jwtConfig = {
  publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  issuer: 'keyloop-test',
  audience: 'keyloop-scheduler',
};
export const jwtEnv = {
  JWT_PUBLIC_KEY: jwtConfig.publicKey,
  JWT_ISSUER: jwtConfig.issuer,
  JWT_AUDIENCE: jwtConfig.audience,
};
export function token(claims: Record<string, unknown> = {}, alg = 'RS256', key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: jwtConfig.issuer,
      aud: jwtConfig.audience,
      exp: now + 300,
      nbf: now - 30,
      dealershipId: 'd1000000-0000-0000-0000-000000000001',
      sub: 'synthetic-subject',
      ...claims,
    }),
  ).toString('base64url');
  const input = header + '.' + payload;
  return (
    input +
    '.' +
    (alg === 'none' ? '' : sign('RSA-SHA256', Buffer.from(input), key).toString('base64url'))
  );
}
export const bearer = (claims?: Record<string, unknown>) => 'Bearer ' + token(claims);
