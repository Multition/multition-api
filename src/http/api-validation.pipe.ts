import { ValidationPipe, type ValidationError } from '@nestjs/common';

import { ApiProblem, type Problem } from './api-problem.js';

function fieldErrors(errors: ValidationError[], parent?: string): NonNullable<Problem['errors']> {
  return errors.flatMap((error) => {
    const field = [parent, error.property].filter(Boolean).join('.') || 'body';
    const messages = Object.values(error.constraints ?? {}).map((message) => ({ field, message }));
    return [...messages, ...fieldErrors(error.children ?? [], field)];
  });
}

export function createApiValidationPipe() {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors) => new ApiProblem({
      status: 422,
      code: 'VALIDATION_FAILED',
      title: 'Validation failed',
      detail: 'Check the supplied fields.',
      errors: fieldErrors(errors),
    }),
  });
}
