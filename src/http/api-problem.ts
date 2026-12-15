import { HttpException } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';

export type Problem = components['schemas']['Problem'];
export type ProblemDetails = Omit<Problem, 'type' | 'requestId'>;

export class ApiProblem extends HttpException {
  constructor(readonly problem: ProblemDetails) {
    super(problem.title, problem.status);
  }
}
