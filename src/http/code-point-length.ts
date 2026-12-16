import { ValidateBy, type ValidationOptions } from 'class-validator';

/** Match PostgreSQL VARCHAR and JSON Schema length limits for Unicode text. */
export function HasCodePointLength(min: number, max: number, options?: ValidationOptions) {
  return ValidateBy({
    name: 'hasCodePointLength',
    validator: {
      validate(value: unknown) {
        if (typeof value !== 'string' || value.includes('\0')) return false;
        const length = [...value].length;
        return length >= min && length <= max;
      },
      defaultMessage: (args) =>
        `${args?.property ?? 'text'} must contain ${min} to ${max} characters and no null characters.`,
    },
  }, options);
}
