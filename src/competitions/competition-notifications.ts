import { Prisma } from '../generated/prisma/client.js';
import { recordNotifications } from '../notifications/record-notifications.js';

export async function notifyCompetitionCaptains(
  tx: Prisma.TransactionClient,
  teamIds: string[],
  actorId: string,
  type: 'COMPETITION_VERIFIED' | 'COMPETITION_REJECTED' | 'COMPETITION_MERGED',
) {
  if (teamIds.length === 0) {
    return;
  }
  // Select by team rather than competition so a merge can notify moved and retained teams alike.
  const captains = await tx.$queryRaw<
    { recipientId: string; recruitmentPostId: string }[]
  >(Prisma.sql`
    SELECT m.user_id AS "recipientId", latest.post_id AS "recruitmentPostId"
    FROM team t
    JOIN team_membership m ON m.team_id = t.team_id AND m.role = 'CAPTAIN' AND m.ended_at IS NULL
    JOIN LATERAL (
      SELECT post_id FROM recruitment_post WHERE team_id = t.team_id
      ORDER BY created_at DESC, post_id DESC LIMIT 1
    ) latest ON true
    WHERE t.team_id IN (${Prisma.join(teamIds.map((id) => Prisma.sql`${id}::uuid`))})
  `);
  await recordNotifications(
    tx,
    captains.map((captain) => ({ ...captain, actorId, type })),
  );
}
