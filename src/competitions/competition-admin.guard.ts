import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';

import type { AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ApiProblem } from '../http/api-problem.js';

@Injectable()
export class CompetitionAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { auth } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!auth.canModerateCompetitions) {
      throw new ApiProblem({
        status: 403,
        code: 'FORBIDDEN',
        title: 'Competition administrator permission required',
        detail: 'Only a competition administrator can review competition proposals.',
      });
    }
    return true;
  }
}
