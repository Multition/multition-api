/**
 * Đội tạm cho test chat đội: cuộc thi chờ xác minh (không vào danh mục), bài FILLED (không lên Search),
 * mỗi MEMBER có đơn ACCEPTED như CHECK `team_membership_source` yêu cầu. Dọn bằng `cleanupTeamFixture`
 * trước `cleanupProfiles`, vì membership và đơn tham chiếu hồ sơ với ON DELETE NO ACTION.
 */
import { randomUUID } from 'node:crypto';

import type { DatabaseService } from '../../src/database.service.js';

export type TeamFixture = {
  competitionId: string;
  teamId: string;
  postId: string;
  conversationId: string;
  /** userId → membershipId của lượt tham gia gần nhất. */
  memberships: Record<string, string>;
};

async function acceptMember(database: DatabaseService, team: TeamFixture, userId: string) {
  const application = await database.application.create({
    // createdAt đặt tường minh để CHECK `resolved_at >= created_at` không phụ thuộc đồng hồ database.
    data: { postId: team.postId, applicantId: userId, status: 'ACCEPTED', createdAt: new Date(Date.now() - 60_000), resolvedAt: new Date() },
  });
  const membership = await database.teamMembership.create({
    data: {
      teamId: team.teamId, competitionId: team.competitionId, userId, role: 'MEMBER', applicationId: application.id,
    },
  });
  team.memberships[userId] = membership.id;
  return membership.id;
}

export async function createTeamFixture(
  database: DatabaseService, captainId: string, memberIds: string[],
): Promise<TeamFixture> {
  const url = `https://example.org/team-chat/${randomUUID()}`;
  const competition = await database.competition.create({
    data: { title: 'Team chat test', organizerName: 'Test organizer', category: 'TECHNOLOGY', officialUrl: url, normalizedOfficialUrl: url },
  });
  const team = await database.team.create({
    data: { competitionId: competition.id, name: 'Team chat test', targetTeamSize: memberIds.length + 2 },
  });
  const captain = await database.teamMembership.create({
    data: { teamId: team.id, competitionId: competition.id, userId: captainId, role: 'CAPTAIN' },
  });
  const seats = Math.max(1, memberIds.length);
  const post = await database.recruitmentPost.create({
    data: {
      teamId: team.id, role: 'Tester', slotsTotal: seats, slotsFilled: seats, description: 'Team chat fixture',
      commitmentMode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 5, closesAt: new Date(Date.now() + 86_400_000),
      status: 'FILLED',
    },
  });
  const conversation = await database.conversation.create({ data: { kind: 'TEAM' } });
  await database.teamConversation.create({ data: { teamId: team.id, conversationId: conversation.id } });

  const fixture: TeamFixture = {
    competitionId: competition.id, teamId: team.id, postId: post.id, conversationId: conversation.id,
    memberships: { [captainId]: captain.id },
  };
  for (const userId of memberIds) await acceptMember(database, fixture, userId);
  return fixture;
}

/** Thêm một thành viên được duyệt sau khi đội đã chat; tăng suất của bài để giữ CHECK FILLED. */
export async function addTeamMember(database: DatabaseService, team: TeamFixture, userId: string) {
  await database.recruitmentPost.update({
    where: { id: team.postId },
    data: { slotsTotal: { increment: 1 }, slotsFilled: { increment: 1 } },
  });
  await database.team.update({ where: { id: team.teamId }, data: { targetTeamSize: { increment: 1 } } });
  return acceptMember(database, team, userId);
}

/** Giả lập rời đội như API đội hình: đặt `ended_at` theo giờ database. */
export async function leaveTeam(database: DatabaseService, team: TeamFixture, userId: string) {
  await database.$executeRaw`
    UPDATE team_membership SET ended_at = GREATEST(now(), joined_at)
    WHERE team_id = ${team.teamId}::uuid AND user_id = ${userId}::uuid AND ended_at IS NULL`;
}

export async function cleanupTeamFixture(database: DatabaseService, team: TeamFixture | undefined) {
  if (!team) return;
  await database.$transaction([
    database.message.deleteMany({ where: { conversationId: team.conversationId } }),
    database.conversation.deleteMany({ where: { id: team.conversationId } }),
    database.teamMembership.deleteMany({ where: { teamId: team.teamId } }),
    database.team.deleteMany({ where: { id: team.teamId } }),
    database.competition.deleteMany({ where: { id: team.competitionId } }),
  ]);
}
