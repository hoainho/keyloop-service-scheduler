// The README's marked command is the one exercised on a fresh CI checkout.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkLinks } from './criteria/agents.mjs';
const command = 'npm ci && npm run build && node scripts/demo-observability.mjs --quickstart';
export function quickstart(markdown) {
  const blocks = [...markdown.matchAll(/<!-- quickstart -->\s*```sh\n([^\n]+)\n```/g)];
  if (blocks.length !== 1 || blocks[0][1] !== command) throw new Error('invalid marked quickstart');
  return blocks[0][1];
}
export function inspectReadme(root, markdown) {
  const errors = [];
  checkLinks(root, 'README.md', markdown, errors);
  const narrative = markdown.split('## AI Collaboration Narrative\n')[1]?.split('\n## ')[0];
  if (!narrative) errors.push('missing AI Collaboration Narrative');
  else if (
    !/four confirmed defect rows/i.test(narrative) ||
    !/two scanner findings/i.test(narrative) ||
    !/seven survivors/i.test(narrative)
  )
    errors.push('missing evidence counters');
  return errors;
}
export function inspectClip(file) {
  if (statSync(file).size > 8000000) throw new Error('clip exceeds 8,000,000 bytes: ' + file);
  const seconds = Number(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        file,
      ],
      { encoding: 'utf8', timeout: 15000 },
    ).trim(),
  );
  if (!(seconds > 0 && seconds <= 120))
    throw new Error('clip must be positive and at most 120 seconds: ' + file);
  execFileSync(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-f', 'null', '-'],
    { timeout: 90000 },
  );
  return seconds;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const readme = readFileSync('README.md', 'utf8');
  if (process.argv[2] === '--quickstart')
    execFileSync('bash', ['-ec', quickstart(readme)], { stdio: 'inherit' });
  else {
    const errors = inspectReadme(process.cwd(), readme);
    for (const file of ['docs/video-script.md', 'docs/evidence/T9/README.md'])
      checkLinks(process.cwd(), file, readFileSync(file, 'utf8'), errors);
    quickstart(readme);
    for (const name of [
      'availability.mp4',
      'booking.mp4',
      'race.mp4',
      'idempotency.mp4',
      'cancel.mp4',
      'swagger.webm',
      'observability.webm',
    ]) {
      const file = join('docs/evidence/features', name);
      if (!readme.includes('](' + file + ')')) errors.push('missing README clip link: ' + name);
      console.log(name, inspectClip(file), 'seconds, decoded');
    }
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('Submission links, narrative, replay command and seven decoded clips passed');
  }
}
