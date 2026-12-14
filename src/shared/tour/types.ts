/** Types for tour.json. schema/tour.schema.json is the contract; keep the two in step. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Source {
  path: string;
  width: number;
  height: number;
  fileSize?: number;
  sha256?: string;
  credit?: string;
  url?: string;
}

export interface Output {
  width: number;
  height: number;
  format: 'png';
}

export interface Frame {
  id: string;
  label?: string;
  rect: Rect;
  /** HH:MM:00. Unset frames get an even spread on export. */
  time?: string;
  isPrimary?: boolean;
  /** Pixel fingerprint from the last export that recorded fingerprints; see the schema. */
  sha256?: string;
}

export interface Tour {
  schemaVersion: 1;
  name: string;
  source: Source;
  output: Output;
  mode: 'time';
  frames: Frame[];
}

/**
 * A problem found in a tour. `code` maps to the message key `tour.issue.<code>` in
 * locales/en.json; `params` fill that message. Errors block export; warnings never do.
 */
export interface TourIssue {
  severity: 'error' | 'warning';
  code: string;
  frameIds?: string[];
  params?: Record<string, string | number>;
}
