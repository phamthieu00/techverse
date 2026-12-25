/**
 * Avro schema resolution and the compatibility rules of a schema registry, cut
 * down to one record with `int`, `long` and `string` fields. Shared by the lab
 * and its tests.
 *
 * Rules from the Avro specification: a field the reader has and the writer
 * lacks needs a default in the reader's schema; a field only the writer has is
 * skipped; `int` may be read as `long`, but not the other way round.
 */

export type AvroType = 'int' | 'long' | 'string';

export interface Field {
  name: string;
  type: AvroType;
  default?: string;
}

export interface Schema {
  version: number;
  fields: Field[];
}

export type Level = 'NONE' | 'BACKWARD' | 'BACKWARD_TRANSITIVE' | 'FORWARD' | 'FULL' | 'FULL_TRANSITIVE';
export const LEVELS: Level[] = ['NONE', 'BACKWARD', 'BACKWARD_TRANSITIVE', 'FORWARD', 'FULL', 'FULL_TRANSITIVE'];

export interface Problem {
  kind: 'missing-default' | 'type';
  field: string;
  /** What the Java deserializer reports. */
  error: string;
  writer: number;
  reader: number;
}

/** Can data written with `writer` be read with `reader`? `undefined` means yes. */
export function resolve(writer: Schema, reader: Schema): Problem | undefined {
  for (const wanted of reader.fields) {
    const found = writer.fields.find((field) => field.name === wanted.name);
    const at = { field: wanted.name, writer: writer.version, reader: reader.version };
    if (!found) {
      if (wanted.default !== undefined) continue;
      return { ...at, kind: 'missing-default', error: `AvroTypeException: Found shop.Payment, expecting shop.Payment, missing required field ${wanted.name}` };
    }
    if (found.type === wanted.type || (found.type === 'int' && wanted.type === 'long')) continue;
    return { ...at, kind: 'type', error: `AvroTypeException: Found ${found.type}, expecting ${wanted.type}` };
  }
  return undefined;
}

/** The registry's check of `next` against the versions already registered, oldest first. */
export function incompatibility(level: Level, next: Schema, earlier: Schema[]): Problem | undefined {
  if (level === 'NONE') return undefined;
  const against = level.endsWith('_TRANSITIVE') ? earlier : earlier.slice(-1);
  for (const old of [...against].reverse()) {
    const backward = level === 'FORWARD' ? undefined : resolve(old, next);
    const forward = level === 'FORWARD' || level.startsWith('FULL') ? resolve(next, old) : undefined;
    const problem = backward ?? forward;
    if (problem) return problem;
  }
  return undefined;
}

const PAYMENT_ID: Field = { name: 'payment_id', type: 'string' };
export const V1: Schema = { version: 1, fields: [PAYMENT_ID, { name: 'cents', type: 'int' }] };
export const V2: Schema = { version: 2, fields: [...V1.fields, { name: 'channel', type: 'string', default: 'web' }] };

export interface Proposal {
  cents: AvroType;
  currency: 'required' | 'default';
  channel: 'keep' | 'drop';
}

/** The learner's version 3: `cents` may change its type, `currency` is new. */
export function version3(proposal: Proposal): Schema {
  return {
    version: 3,
    fields: [
      PAYMENT_ID,
      { name: 'cents', type: proposal.cents },
      proposal.channel === 'keep' ? { name: 'channel', type: 'string', default: 'web' } : { name: 'channel', type: 'string' },
      proposal.currency === 'default' ? { name: 'currency', type: 'string', default: 'EUR' } : { name: 'currency', type: 'string' },
    ],
  };
}

/** Next month's careless pull request: somebody "tidies up" the default of `channel`. */
export function careless(previous: Schema): Schema {
  return { version: previous.version + 1, fields: previous.fields.map((field) => (field.name === 'channel' ? { name: field.name, type: field.type } : field)) };
}

/** One field per line, the way it looks in the `.avsc` file. */
export function printSchema(schema: Schema): string[] {
  return schema.fields.map((field) => `{"name": "${field.name}", "type": "${field.type}"${field.default === undefined ? '' : `, "default": "${field.default}"`}}`);
}
