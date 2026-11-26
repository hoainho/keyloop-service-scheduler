// Containment check for evidence/report writers whose output path is dynamic. The resolved
// result (following symlinks of the deepest existing parent) must stay inside the repository
// root or inside the writer's own owned directory (for example its mkdtemp).
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const REPO_ROOT = resolve(new URL('../..', import.meta.url).pathname);

// Fail closed: only a definite "does not exist" (ENOENT on lstat, which does not follow links)
// makes a component missing. A symlink that cannot be fully resolved (dangling terminal or
// parent, loop) and any other lstat/realpath error are ambiguous and refuse the write, because
// the writer would otherwise open the original pathname through the link.
function realish(path) {
  const missing = [];
  let current = resolve(path);
  for (;;) {
    try {
      lstatSync(current);
      break;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw ambiguous(path);
      missing.unshift(relative(dirname(current), current));
      current = dirname(current);
    }
  }
  try {
    return resolve(realpathSync(current), ...missing);
  } catch {
    throw ambiguous(path);
  }
}

function ambiguous(path) {
  return new Error(
    `refusing to write through an unresolvable or ambiguous symlink: ${relative(process.cwd(), resolve(path))}`,
  );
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
