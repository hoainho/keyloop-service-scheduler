// Containment check for evidence/report writers whose output path is dynamic. The resolved
// result (following symlinks of the deepest existing parent) must stay inside the repository
// root or inside the writer's own owned directory (for example its mkdtemp).
import { existsSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const REPO_ROOT = resolve(new URL('../..', import.meta.url).pathname);

function realish(path) {
  const missing = [];
  let current = resolve(path);
  while (!existsSync(current)) {
    missing.unshift(relative(dirname(current), current));
    current = dirname(current);
  }
  return resolve(realpathSync(current), ...missing);
}

export function insideRoots(path, roots = [REPO_ROOT]) {
  const absolute = resolve(path);
  const real = realish(absolute);
  for (const root of roots) {
    const realRoot = realish(root);
    if (real === realRoot || real.startsWith(realRoot + sep)) return absolute;
  }
  throw new Error(
    `refusing to write outside the allowed root: ${relative(process.cwd(), absolute)}`,
  );
}
