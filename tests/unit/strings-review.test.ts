import { describe, expect, it } from 'vitest';
import { parse, render, type Row } from '../../scripts/strings-review.ts';

const row = (r: Partial<Row> & { key: string }): Row => ({
  status: '',
  reviewer: '',
  pr: '',
  commit: '',
  hash: '',
  ...r,
});
const none = () => undefined;

describe('strings review', () => {
  it('adds new keys as Draft and marks extra-care keys', () => {
    const md = render({ 'a.two': 'new' }, new Map(), ['a.two'], none);
    expect(md).toContain('| `a.two` | a ⚑ | Draft |  |  |  |');
  });

  it('stamps the squash commit once the PR is on main', () => {
    const first = render({ 'a.one': 'hi' }, new Map(), [], none);
    const old = parse(first);
    old.set('a.one', { ...old.get('a.one')!, status: 'Awaiting merge', reviewer: 'gh', pr: '#79' });
    const pending = render({ 'a.one': 'hi' }, old, [], none);
    expect(pending).toContain('| Awaiting merge | gh | #79 |  |');
    const merged = render({ 'a.one': 'hi' }, parse(pending), [], (pr) =>
      pr === '#79' ? 'abc1234' : undefined,
    );
    expect(merged).toContain('| Reviewed | gh | #79 | abc1234 |');
  });

  it('flags reviewed text that changed and keeps the review evidence', () => {
    const old = new Map([
      [
        'a.one',
        row({
          key: 'a.one',
          status: 'Reviewed',
          reviewer: 'gh',
          pr: '#79',
          commit: 'abc1234',
          hash: 'stale000',
        }),
      ],
    ]);
    const md = render({ 'a.one': 'changed' }, old, [], none);
    expect(md).toContain('| Changed since review | gh | #79 | abc1234 |');
  });

  it('round-trips through parse', () => {
    const md = render({ 'a.one': 'hi', 'b.two': 'yo' }, new Map(), ['b.two'], none);
    expect(render({ 'a.one': 'hi', 'b.two': 'yo' }, parse(md), ['b.two'], none)).toBe(md);
  });
});
