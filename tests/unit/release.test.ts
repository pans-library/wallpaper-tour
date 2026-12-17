import { describe, expect, it } from 'vitest';
import {
  milestoneName,
  needsSampleHeic,
  previousTag,
  releaseNotes,
  summaryProblem,
  tagMessage,
  unreviewedFlagged,
  VERSION,
} from '../../scripts/release.ts';

describe('release', () => {
  it('writes tag messages in the format every release so far has used', () => {
    expect(milestoneName('M1 Server (v0.0.3)')).toBe('M1 Server');
    expect(tagMessage('v0.0.3', 'M1 Server (v0.0.3)', 'workspace and Library API')).toBe(
      'v0.0.3: M1 Server milestone (workspace and Library API)',
    );
    expect(tagMessage('v0.0.1', 'Setup (v0.0.1)', 'scaffold, CI')).toBe(
      'v0.0.1: Setup milestone (scaffold, CI)',
    );
  });

  it('accepts only vX.Y.Z', () => {
    for (const ok of ['v0.0.3', 'v1.12.0']) expect(VERSION.test(ok), ok).toBe(true);
    for (const bad of ['0.0.3', 'v0.0', 'v0.0.3-rc1', 'v0.0.3 '])
      expect(VERSION.test(bad), bad).toBe(false);
  });

  it('blocks on ⚑ strings that are not Reviewed, and ignores unflagged ones', () => {
    const md = [
      '| Key | Screen | Status | Reviewer | PR | Commit | Text hash |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      '| `a.ok` | a ⚑ | Reviewed | gh | #1 | abc1234 | 11111111 |',
      '| `a.draft` | a ⚑ | Draft |  |  |  | 22222222 |',
      '| `a.changed` | a ⚑ | Changed since review | gh | #1 | abc1234 | 33333333 |',
      '| `a.waiting` | a ⚑ | Awaiting merge | gh | #2 |  | 44444444 |',
      '| `b.plain` | b | Draft |  |  |  | 55555555 |',
    ].join('\n');
    expect(unreviewedFlagged(md)).toEqual([
      { key: 'a.draft', status: 'Draft' },
      { key: 'a.changed', status: 'Changed since review' },
      { key: 'a.waiting', status: 'Awaiting merge' },
    ]);
  });

  it('asks for a sample HEIC on minor and major releases only', () => {
    expect(needsSampleHeic('v0.1.0')).toBe(true);
    expect(needsSampleHeic('v1.0.0')).toBe(true);
    expect(needsSampleHeic('v0.0.3')).toBe(false);
    expect(needsSampleHeic('v0.1.1')).toBe(false);
  });
});

describe('release summary', () => {
  const title = 'M2 Viewer (v0.0.4)';

  it('accepts what the milestone delivered', () => {
    expect(summaryProblem('OpenSeadragon editor, frames and filmstrip', title)).toBeNull();
  });

  it('refuses a summary that repeats the milestone, as pasted from a dry run', () => {
    expect(summaryProblem('M2 Viewer milestone (OpenSeadragon editor)', title)).toMatch(
      /M2 Viewer milestone/,
    );
    expect(summaryProblem('m2 viewer: OpenSeadragon editor', title)).not.toBeNull();
    expect(summaryProblem('Some milestone (OpenSeadragon editor)', null)).not.toBeNull();
  });

  it('refuses a summary that repeats the version', () => {
    expect(summaryProblem('v0.0.4: OpenSeadragon editor', title)).toMatch(/the version/);
  });
});

describe('release notes', () => {
  it('starts the notes from the previous version', () => {
    const tags = ['v0.0.1', 'v0.0.2', 'v0.0.10', 'v0.0.3', 'keep/x', 'v0.1.0'];
    expect(previousTag(tags, 'v0.0.4')).toBe('v0.0.3');
    expect(previousTag(tags, 'v0.0.11')).toBe('v0.0.10');
    expect(previousTag(tags, 'v0.2.0')).toBe('v0.1.0');
    expect(previousTag(tags, 'v0.0.1')).toBeNull();
  });

  it('opens with the milestone summary, with a hidden HEIC reminder when one is due', () => {
    expect(releaseNotes('M2 Viewer (v0.0.4)', 'OpenSeadragon viewer', false)).toBe(
      'M2 Viewer milestone: OpenSeadragon viewer.\n',
    );
    expect(releaseNotes('M4 Mac check (v0.1.0)', 'tour plays on a Mac', true)).toContain(
      '<!-- Before publishing: attach the sample HEIC',
    );
  });
});
