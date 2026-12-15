/**
 * Output sizes. See docs/design.md, "Version 1 features": 5K, 4K, the two MacBook Pro panels,
 * 1440p and 1080p as presets, largest first, plus any custom size. No Node imports: the browser
 * uses it.
 */
import type { Output } from './types.ts';

export interface OutputPreset {
  /** Stable id; its label is `editor.size.preset.<id>` in locales/en.json. */
  id: '5k' | '4k' | 'mbp16' | 'mbp14' | 'qhd' | 'fhd';
  width: number;
  height: number;
}

export const OUTPUT_PRESETS: readonly OutputPreset[] = [
  { id: '5k', width: 5120, height: 2880 },
  { id: '4k', width: 3840, height: 2160 },
  { id: 'mbp16', width: 3456, height: 2234 },
  { id: 'mbp14', width: 3024, height: 1964 },
  { id: 'qhd', width: 2560, height: 1440 },
  { id: 'fhd', width: 1920, height: 1080 },
];

/** A new tour starts at 5K. */
export const DEFAULT_OUTPUT: Output = { width: 5120, height: 2880, format: 'png' };
