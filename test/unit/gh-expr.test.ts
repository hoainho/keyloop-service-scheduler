import { describe, expect, it } from 'vitest';
import { evaluate, jobRuns, looseEquals } from '../../tools/delivery/gh-expr.mjs';

const ctx = (repository: unknown) => ({
  event_name: 'push',
  event: repository === undefined ? {} : { repository },
});
const EXACT = "${{ toJSON(github.event.repository.private) == 'false' }}";
const LOOSE = 'github.event.repository.private == false';
const wrap = (context: object) => ({ github: context });

describe('GitHub expression semantics used by the CodeQL guard', () => {
  it('T0-18 loose equality coerces null and false to 0, so the loose guard is unsafe', () => {
    expect(looseEquals(null, false)).toBe(true);
    expect(jobRuns(LOOSE, wrap(ctx({ private: null })))).toBe(true);
    expect(jobRuns(LOOSE, wrap(ctx({})))).toBe(true);
    expect(jobRuns(LOOSE, wrap(ctx(undefined)))).toBe(true);
  });

  it('T0-18 exact Boolean check runs only for a literal false', () => {
    const cases: Array<[string, unknown, boolean]> = [
      ['false', { private: false }, true],
      ['true', { private: true }, false],
      ['null', { private: null }, false],
      ['missing flag', {}, false],
      ['string "false"', { private: 'false' }, false],
      ['number 0', { private: 0 }, false],
      ['empty string', { private: '' }, false],
      ['object', { private: {} }, false],
    ];
    for (const [label, repository, expected] of cases) {
      expect(jobRuns(EXACT, wrap(ctx(repository))), label).toBe(expected);
    }
    expect(jobRuns(EXACT, wrap(ctx(undefined))), 'missing repository').toBe(false);
  });

  it('T0-18 unparseable guards fail closed and evaluator follows documented operators', () => {
    expect(
      jobRuns('${{ github.event.repository.private ~~ false }}', wrap(ctx({ private: false }))),
    ).toBe(false);
    expect(evaluate("'ABC' == 'abc'", {})).toBe(true);
    expect(evaluate('1 == 1 && !false', {})).toBe(true);
    expect(evaluate("toJSON('false')", {})).toBe('"false"');
  });
});
