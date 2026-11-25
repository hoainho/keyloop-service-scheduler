import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function has(root, path) {
  return existsSync(join(root, path));
}

export function text(root, path, errors) {
  if (!has(root, path)) {
    errors.push(`missing required file: ${path}`);
    return null;
  }
  return readFileSync(join(root, path), 'utf8');
}

export function json(root, path, errors) {
  const raw = text(root, path, errors);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    errors.push(`${path} is not valid JSON: ${error.message}`);
    return null;
  }
}

export function requirePattern(errors, label, content, pattern, message) {
  if (content !== null && !pattern.test(content)) errors.push(`${label}: ${message}`);
}
