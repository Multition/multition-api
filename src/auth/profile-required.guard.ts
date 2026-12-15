import { Inject, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';

import { DatabaseService } from '../database.service.js';
import { ApiProblem } from '../http/api-problem.js';
import type { AuthenticatedRequest } from './supabase-auth.guard.js';

@Injectable()
export class ProfileRequiredGuard implements CanActivate {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { auth } = context.switchToHttp().getRequest<Partial<AuthenticatedRequest>>();
    if (!auth) throw new UnauthorizedException();

    const profile = await this.database.userProfile.findUnique({
      where: { userId: auth.userId },
      select: { userId: true },
    });
    if (!profile) {
      throw new ApiProblem({
        status: 403,
        code: 'PROFILE_REQUIRED',
        title: 'Profile required',
        detail: 'Complete your profile before using this feature.',
      });
    }
    return true;
  }
}
