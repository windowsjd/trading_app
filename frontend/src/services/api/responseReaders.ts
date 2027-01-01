/**
 * Field readers for API payloads: a value without the contract's shape is a
 * read error, never guessed. React- and transport-free.
 */
export class ResponseShapeError extends Error {
  constructor() {
    super('서버 응답을 확인할 수 없습니다.');
    this.name = 'ResponseShapeError';
  }
}

export type Json = Record<string, unknown>;
export const fail = (): never => { throw new ResponseShapeError(); };
export const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
export const record = (value: unknown): Json => (isRecord(value) ? value : fail());
export const text = (value: unknown): string => (typeof value === 'string' && value.length > 0 ? value : fail());
export const flag = (value: unknown): boolean => (typeof value === 'boolean' ? value : fail());
export const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fail());
export const time = (value: unknown): string => (Number.isNaN(Date.parse(text(value))) ? fail() : text(value));
export const orNull = <T,>(value: unknown, read: (value: unknown) => T): T | null => (value === null || value === undefined ? null : read(value));
export const list = <T,>(value: unknown, read: (value: unknown) => T): T[] => (Array.isArray(value) ? value.map(read) : fail());
export const oneOf = <const T extends string>(value: unknown, options: readonly T[]): T =>
  (options.includes(value as T) ? value as T : fail());
/** A calendar day ("2027-01-18"). */
export const toDay = (value: unknown): string => (/^\d{4}-\d{2}-\d{2}$/.test(text(value)) ? text(value) : fail());
/** A percent figure ("-3.40"). */
export const toRate = (value: unknown): string => (/^-?\d+(\.\d+)?$/.test(text(value)) ? text(value) : fail());
