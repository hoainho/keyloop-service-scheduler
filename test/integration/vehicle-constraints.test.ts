import { it } from 'vitest';
import { suite, conflicts, scenarios, overlap } from '../helpers/schema-fixture.js';
const f = suite();
const { title, resource, patch } = conflicts[2];
it.each(scenarios)(title + ' %s', async (s) => overlap(f.c, resource, patch, s));
