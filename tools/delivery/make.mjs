/** Minimal Makefile target parsing (line based): a target runs until the next non-recipe line. */
export function targetBlock(makeText, name) {
  const lines = makeText.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (start === -1) return undefined;
  const recipe = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('\t')) break;
    recipe.push(line);
  }
  return { header: lines.at(start) ?? '', recipe };
}

export function removeTarget(makeText, name) {
  const lines = makeText.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (start === -1) return makeText;
  let end = start + 1;
  while (end < lines.length && (lines.at(end) ?? '').startsWith('\t')) end += 1;
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n');
}
