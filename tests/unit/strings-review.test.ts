import { describe, expect, it } from 'vitest';
import { render } from '../../scripts/strings-review.ts';

describe('strings review', () => {
  it('adds new keys as Draft and flags edited reviewed keys', () => {
    const old = new Map([
      ['a.one', { key: 'a.one', status: 'Reviewed', reviewer: 'GH', hash: 'stale000', tag: '' }],
    ]);
    const md = render({ 'a.one': 'changed', 'a.two': 'new' }, old, ['a.two']);
    expect(md).toContain('| `a.one` | a | Changed since review | GH |');
    expect(md).toContain('| `a.two` | a ⚑ | Draft |');
  });
});
