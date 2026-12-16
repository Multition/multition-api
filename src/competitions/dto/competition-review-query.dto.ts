import { Allow } from 'class-validator';

export class CompetitionReviewQueryDto {
  // The shared pagination helper validates these fields and the cursor scope.
  @Allow()
  cursor?: unknown;

  @Allow()
  limit?: unknown;
}
