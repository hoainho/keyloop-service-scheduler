import pg from 'pg';
import demo from '../../seeds/demo-v1.json' with { type: 'json' };

export const catalogNames = Object.keys(demo).sort();

export async function seedRows(c) {
  for (const [table, rows] of Object.entries(demo)) {
    const columns = Object.keys(rows[0]).map(pg.escapeIdentifier).join(',');
    for (const row of rows) {
      const values = Object.values(row);
      await c.query(
        `INSERT INTO public.${pg.escapeIdentifier(table)} (${columns}) VALUES (${values.map((_, i) => '$' + (i + 1)).join(',')})`,
        values,
      );
    }
  }
}

function validateCalendar({ timezone, weekly_opening_hours: hours }) {
  new Intl.DateTimeFormat('en', { timeZone: timezone });
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  if (Object.keys(hours).length !== 7) throw new Error('DEMO_INVALID_HOURS');
  for (const day of days) {
    const intervals = new Map(Object.entries(hours)).get(day);
    if (!Array.isArray(intervals)) throw new Error('DEMO_INVALID_HOURS');
    let previous = 0;
    for (const pair of intervals) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new Error('DEMO_INVALID_HOURS');
      const [start, end] = pair;
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < previous ||
        end <= start ||
        end > 1440
      )
        throw new Error('DEMO_INVALID_HOURS');
      previous = end;
    }
  }
}
export async function checkCatalog(c) {
  validateCalendar(demo.dealerships[0]);
  let empty = 0;
  for (const [table, rows] of Object.entries(demo)) {
    // Compare JSONB multisets in the server, including every column and duplicate count.
    const name = 'public.' + pg.escapeIdentifier(table);
    const {
      rows: [state],
    } = await c.query(
      `WITH actual AS (SELECT to_jsonb(t) AS item FROM ${name} t),
   expected AS (SELECT value AS item FROM jsonb_array_elements($1::jsonb))
   SELECT NOT EXISTS(SELECT FROM actual) AS empty,
   NOT EXISTS((TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)) AS matches`,
      [JSON.stringify(rows)],
    );
    if (state.empty) empty++;
    else if (!state.matches) throw new Error('DB_CATALOG_MISMATCH');
  }
  if (empty !== 0 && empty !== catalogNames.length) throw new Error('DB_CATALOG_MISMATCH');
  return empty === catalogNames.length ? 'empty' : 'exact';
}
