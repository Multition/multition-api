import { Inject, Injectable } from '@nestjs/common';

import { DatabaseService } from '../database.service.js';
import { ApiProblem } from '../http/api-problem.js';
import { recordNotifications } from '../notifications/record-notifications.js';

function membershipNotFound() {
  return new ApiProblem({
    status: 404,
    code: 'NOT_FOUND',
    title: 'Team membership not found',
    detail: 'The requested membership is unavailable.',
  });
}

@Injectable()
export class TeamMembershipService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  remove(userId: string, teamId: string, membershipId: string): Promise<void> {
    userId = userId.toLowerCase();
    return this.database.$transaction(
      async (tx) => {
        // Team writes serialize roster/capacity changes before taking membership locks.
        await tx.$queryRaw`
          SELECT team_id FROM team WHERE team_id = ${teamId}::uuid FOR UPDATE
        `;
        // Chat sends hold FOR SHARE on this row; departure waits for an in-flight send.
        await tx.$queryRaw`
          SELECT membership_id FROM team_membership
          WHERE team_id = ${teamId}::uuid AND membership_id = ${membershipId}::uuid FOR UPDATE
        `;
        const membership = await tx.teamMembership.findFirst({
          where: { id: membershipId, teamId },
          select: { userId: true, role: true, joinedAt: true, endedAt: true, applicationId: true },
        });
        if (!membership) {
          throw membershipNotFound();
        }
        if (membership.userId !== userId) {
          const caller = await tx.teamMembership.findFirst({
            where: { teamId, userId, endedAt: null },
            select: { role: true },
          });
          if (!caller) {
            throw membershipNotFound();
          }
          if (caller.role !== 'CAPTAIN') {
            throw new ApiProblem({
              status: 403,
              code: 'FORBIDDEN',
              title: 'Captain permission required',
              detail: 'Only the current captain can remove another team member.',
            });
          }
        }
        if (membership.endedAt !== null) {
          return;
        }
        if (membership.role === 'CAPTAIN') {
          throw new ApiProblem({
            status: 409,
            code: 'CAPTAIN_CANNOT_LEAVE',
            title: 'The captain cannot leave',
            detail: 'The current captain cannot end their own membership.',
          });
        }
        // The API clock can lag the database clock that originally recorded joinedAt.
        const endedAt = new Date(Math.max(Date.now(), membership.joinedAt.getTime()));
        await tx.teamMembership.update({
          where: { id: membershipId },
          data: { endedAt },
        });
        if (membership.userId !== userId && membership.applicationId) {
          await recordNotifications(tx, [{
            recipientId: membership.userId, actorId: userId,
            type: 'TEAM_MEMBER_REMOVED', applicationId: membership.applicationId,
          }]);
        }
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
