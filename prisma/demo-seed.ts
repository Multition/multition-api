import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  demoApplications,
  demoCompetitions,
  demoCvs,
  demoEvidence,
  demoMemberships,
  demoPosts,
  demoProfiles,
  demoTeams,
} from './demo-data.js';

/**
 * Ghi dữ liệu demo trong một giao dịch. Chạy lại cho cùng kết quả: bản ghi demo được upsert theo
 * ID cố định, danh sách con (kỹ năng, lĩnh vực, minh chứng) của hồ sơ và bài demo được ghi lại.
 * Bản ghi không thuộc demo không bị xóa.
 */
export async function seedDemoData(prisma: PrismaClient) {
  await prisma.$transaction(
    async (tx) => {
      const userIds = demoProfiles.map((p) => p.profile.userId);
      for (const { profile } of demoProfiles) {
        await tx.userProfile.upsert({ where: { userId: profile.userId }, create: profile, update: profile });
      }
      await tx.profileSkill.deleteMany({ where: { userId: { in: userIds } } });
      await tx.profileSkill.createMany({
        data: demoProfiles.flatMap((p) =>
          p.skills.map((skillName, position) => ({ userId: p.profile.userId, skillName, position })),
        ),
      });
      await tx.profileInterest.deleteMany({ where: { userId: { in: userIds } } });
      await tx.profileInterest.createMany({
        data: demoProfiles.flatMap((p) => p.interests.map((category) => ({ userId: p.profile.userId, category }))),
      });
      await tx.profileEvidence.deleteMany({ where: { userId: { in: userIds } } });
      await tx.profileEvidence.createMany({ data: demoEvidence });

      // CV cũ đứng trước CV hiện hành trong demoCvs để không vi phạm "một CV hiện hành".
      for (const cv of demoCvs) {
        await tx.cvDocument.upsert({ where: { id: cv.id! }, create: cv, update: cv });
      }
      // Đích của MERGED đứng trước nguồn trong demoCompetitions.
      for (const competition of demoCompetitions) {
        await tx.competition.upsert({ where: { id: competition.id! }, create: competition, update: competition });
      }
      for (const team of demoTeams) {
        await tx.team.upsert({ where: { id: team.id! }, create: team, update: team });
      }
      for (const { post } of demoPosts) {
        await tx.recruitmentPost.upsert({ where: { id: post.id! }, create: post, update: post });
      }
      const postIds = demoPosts.map((p) => p.post.id!);
      await tx.recruitmentPostSkill.deleteMany({ where: { postId: { in: postIds } } });
      await tx.recruitmentPostSkill.createMany({
        data: demoPosts.flatMap((p) =>
          p.requiredSkills.map((skillName, position) => ({ postId: p.post.id!, skillName, position })),
        ),
      });
      // Đơn trước membership: membership MEMBER trỏ tới đơn ACCEPTED.
      for (const application of demoApplications) {
        await tx.application.upsert({ where: { id: application.id! }, create: application, update: application });
      }
      for (const membership of demoMemberships) {
        await tx.teamMembership.upsert({ where: { id: membership.id! }, create: membership, update: membership });
      }
    },
    { timeout: 30_000 },
  );

  return {
    profiles: demoProfiles.length,
    competitions: demoCompetitions.length,
    teams: demoTeams.length,
    memberships: demoMemberships.length,
    posts: demoPosts.length,
    applications: demoApplications.length,
  };
}
