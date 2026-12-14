import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import schema from '../../../schema/tour.schema.json' with { type: 'json' };
import type { Tour, TourIssue } from './types.ts';

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats.default(ajv, ['uri']);

/** Compiled once; shared by the UI and the server. */
export const validateSchema = ajv.compile<Tour>(schema);

/** Checks a parsed tour.json against the schema. Each schema error becomes a `schema` issue. */
export function schemaIssues(data: unknown): TourIssue[] {
  if (validateSchema(data)) return [];
  return (validateSchema.errors ?? []).map((e) => ({
    severity: 'error',
    code: 'schema',
    params: { path: e.instancePath || '/', detail: e.message ?? e.keyword },
  }));
}
