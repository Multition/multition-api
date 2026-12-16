import { applyDecorators } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';

export function ApiPageQuery() {
  return applyDecorators(
    ApiQuery({
      name: 'cursor', required: false, schema: { type: 'string', minLength: 1, maxLength: 2048 },
      description: 'Opaque nextCursor from a previous page of the same query.',
    }),
    ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }),
  );
}
