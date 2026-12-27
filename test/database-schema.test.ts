/**
 * Kiểm tra schema, ràng buộc và seed trên PostgreSQL đã chạy migration.
 * Chạy khi có DATABASE_URL từ môi trường hoặc `.env` (CI cấp DB test). Seed là idempotent nên chạy trên DB dev cũng an toàn;
 * các ca vi phạm ràng buộc chạy trong giao dịch và luôn ROLLBACK.
 */
import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { DEMO_SEED_LOCK, seedDemoData } from '../prisma/demo-seed.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const url = process.env.DATABASE_URL;

describe.runIf(Boolean(url))('database schema and demo seed', () => {
  let prisma: PrismaClient;
  let db: pg.Client;

  /** Chạy các câu lệnh trong giao dịch rồi rollback; trả SQLSTATE của lỗi đầu tiên (hoặc null). */
  async function sqlState(...statements: string[]): Promise<string | null> {
    await db.query('BEGIN');
    try {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [DEMO_SEED_LOCK]);
      for (const sql of statements) await db.query(sql);
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? 'unknown';
    } finally {
      await db.query('ROLLBACK');
    }
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
    db = new pg.Client({ connectionString: url });
    await db.connect();
    await seedDemoData(prisma);
  });

  afterAll(async () => {
    await db?.end();
    await prisma?.$disconnect();
  });

  it('keeps migration-created tables behind the application database connection', async () => {
    const protectedTables = ['user_profile', 'cv_document', 'application', 'message', '_prisma_migrations'];
    const { rows } = await db.query<{ tablename: string; rowsecurity: boolean }>(
      'SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = current_schema() AND tablename = ANY($1::name[])',
      [protectedTables],
    );
    expect(rows).toHaveLength(protectedTables.length);
    expect(rows.filter((table) => !table.rowsecurity).map((table) => table.tablename)).toEqual([]);
  });

  describe('seed', () => {
    it('is repeatable with stable IDs', async () => {
      const before = await prisma.recruitmentPost.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
      await seedDemoData(prisma);
      const after = await prisma.recruitmentPost.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
      expect(after).toEqual(before);
      expect(await prisma.profileSkill.count({ where: { userId: ID.users.an } })).toBe(3);
    });

    it('lists only verified competitions in the catalog, featured ones on Home', async () => {
      const verified = await prisma.competition.findMany({ where: { verificationStatus: 'VERIFIED' } });
      expect(verified.map((c) => c.id).sort()).toEqual(
        [ID.competitions.icpc, ID.competitions.imagineCup, ID.competitions.hultPrize, ID.competitions.spaceApps].sort(),
      );
      expect(verified.filter((c) => c.featured)).toHaveLength(3);
    });

    it('reads posts of a competition through the team, including a pending competition', async () => {
      const novaPosts = await prisma.recruitmentPost.findMany({
        where: { team: { competitionId: ID.competitions.imagineCup }, status: 'OPEN' },
        select: { id: true },
      });
      expect(novaPosts.map((p) => p.id).sort()).toEqual([ID.posts.novaMobileOpen, ID.posts.orbitDesignerOpen].sort());

      const pendingPost = await prisma.recruitmentPost.findUniqueOrThrow({
        where: { id: ID.posts.laXanhDesignOpen },
        include: { team: { include: { competition: true } } },
      });
      expect(pendingPost.team.competition.verificationStatus).toBe('PENDING_VERIFICATION');
    });

    it('matches the Nova example: 3/4 members and one open seat leave 0 to publish', async () => {
      const capacity = async (teamId: string) => {
        const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
        const members = await prisma.teamMembership.count({ where: { teamId, endedAt: null } });
        const open = await prisma.recruitmentPost.findMany({
          where: { teamId, status: 'OPEN', closesAt: { gt: new Date() } },
          select: { slotsTotal: true, slotsFilled: true },
        });
        const reserved = open.reduce((sum, p) => sum + p.slotsTotal - p.slotsFilled, 0);
        return { members, reserved, available: team.targetTeamSize - members - reserved };
      };
      expect(await capacity(ID.teams.nova)).toEqual({ members: 3, reserved: 1, available: 0 });
      // Đạt đã rời Bitwise: đơn vẫn ACCEPTED, bài vẫn FILLED, suất trống đã được bài mới giữ.
      expect(await capacity(ID.teams.bitwise)).toEqual({ members: 1, reserved: 2, available: 0 });
      // Bài của Đom Đóm lưu OPEN nhưng đã quá closesAt, nên không giữ suất.
      expect(await capacity(ID.teams.domDom)).toEqual({ members: 1, reserved: 0, available: 3 });
    });

    it('keeps the history of a member who left', async () => {
      const left = await prisma.teamMembership.findUniqueOrThrow({
        where: { id: ID.memberships.bitwiseDatEnded },
        include: { application: { include: { post: true } } },
      });
      expect(left.endedAt).not.toBeNull();
      expect(left.application?.status).toBe('ACCEPTED');
      expect(left.application?.post.status).toBe('FILLED');
    });
  });

  describe('keyword folding', () => {
    it.each([
      ['dom dom', 'Đom Đóm'],
      ['DUNG', 'Hoàng Đức Dũng'],
      ['y tuong xanh', 'Cuộc thi Ý tưởng Xanh Sinh viên 2027'],
      ['thiet ke do hoa', 'Thiết kế đồ họa'],
    ])('"%s" matches "%s"', async (q, text) => {
      const { rows } = await db.query<{ hit: boolean }>(
        `SELECT multition_search_fold($2) LIKE '%' || multition_search_fold($1) || '%' AS hit`,
        [q, text],
      );
      expect(rows[0]?.hit).toBe(true);
    });

    it('folds decomposed (NFD) input the same way', async () => {
      const { rows } = await db.query<{ folded: string }>('SELECT multition_search_fold($1) AS folded', [
        'Đom Đóm'.normalize('NFD'),
      ]);
      expect(rows[0]?.folded).toBe('dom dom');
    });
  });

  describe('constraints', () => {
    const uuid = (n: number) => `99999999-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const now = 'now()';

    it('allows a new attempt after withdrawal but only one pending application', async () => {
      const pending = (n: number) =>
        `INSERT INTO application (application_id, post_id, applicant_id, status)
         VALUES ('${uuid(n)}', '${ID.posts.gieoFinanceOpen}', '${ID.users.an}', 'PENDING')`;
      expect(await sqlState(pending(1))).toBeNull();
      expect(await sqlState(pending(1), pending(2))).toBe('23505');
    });

    it('allows one active membership per user and competition', async () => {
      // Chi đang ở Nova (Imagine Cup); thêm Chi vào Orbit cùng cuộc thi phải bị chặn.
      expect(
        await sqlState(
          `INSERT INTO application (application_id, post_id, applicant_id, status, resolved_at)
           VALUES ('${uuid(2)}', '${ID.posts.orbitDesignerOpen}', '${ID.users.chi}', 'ACCEPTED', ${now})`,
          `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role, application_id)
           VALUES ('${uuid(3)}', '${ID.teams.orbit}', '${ID.competitions.imagineCup}', '${ID.users.chi}', 'MEMBER', '${uuid(2)}')`,
        ),
      ).toBe('23505');
    });

    it('allows rejoining after the previous membership ended', async () => {
      expect(
        await sqlState(
          `INSERT INTO recruitment_post (post_id, team_id, role, slots_total, description, commitment_mode,
             min_hours_per_week, max_hours_per_week, closes_at)
           VALUES ('${uuid(4)}', '${ID.teams.bitwise}', 'Dự bị', 1, 'Rejoin', 'ONLINE', 1, 2, now() + interval '1 day')`,
          `INSERT INTO application (application_id, post_id, applicant_id, status, resolved_at)
           VALUES ('${uuid(5)}', '${uuid(4)}', '${ID.users.dat}', 'ACCEPTED', ${now})`,
          `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role, application_id)
           VALUES ('${uuid(6)}', '${ID.teams.bitwise}', '${ID.competitions.icpc}', '${ID.users.dat}', 'MEMBER', '${uuid(5)}')`,
        ),
      ).toBeNull();
    });

    it('rejects a membership whose competition differs from its team', async () => {
      expect(
        await sqlState(
          `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role, application_id)
           VALUES ('${uuid(7)}', '${ID.teams.nova}', '${ID.competitions.icpc}', '${ID.users.an}', 'MEMBER',
             '${ID.applications.anToNovaMobilePending}')`,
        ),
      ).toBe('23503');
    });

    it('allows one active captain per team and requires an application for members', async () => {
      expect(
        await sqlState(
          `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role)
           VALUES ('${uuid(8)}', '${ID.teams.gieo}', '${ID.competitions.hultPrize}', '${ID.users.an}', 'CAPTAIN')`,
        ),
      ).toBe('23505');
      expect(
        await sqlState(
          `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role)
           VALUES ('${uuid(9)}', '${ID.teams.gieo}', '${ID.competitions.hultPrize}', '${ID.users.an}', 'MEMBER')`,
        ),
      ).toBe('23514');
    });

    it('moves membership competition keys with the team on merge (ON UPDATE CASCADE)', async () => {
      await db.query('BEGIN');
      try {
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [DEMO_SEED_LOCK]);
        await db.query(`UPDATE team SET competition_id = $1 WHERE team_id = $2`, [ID.competitions.icpc, ID.teams.domDom]);
        const { rows } = await db.query<{ competition_id: string }>(
          `SELECT competition_id FROM team_membership WHERE team_id = $1`,
          [ID.teams.domDom],
        );
        expect(rows.map((r) => r.competition_id)).toEqual([ID.competitions.icpc]);
      } finally {
        await db.query('ROLLBACK');
      }
    });

    it('never fills more seats than the post offers', async () => {
      expect(
        await sqlState(`UPDATE recruitment_post SET slots_filled = 2 WHERE post_id = '${ID.posts.novaMobileOpen}'`),
      ).toBe('23514');
      // OPEN với đủ suất phải chuyển FILLED trong cùng giao dịch duyệt.
      expect(
        await sqlState(`UPDATE recruitment_post SET slots_filled = 1 WHERE post_id = '${ID.posts.novaMobileOpen}'`),
      ).toBe('23514');
      expect(
        await sqlState(
          `UPDATE recruitment_post SET slots_filled = 1, status = 'FILLED' WHERE post_id = '${ID.posts.novaMobileOpen}'`,
        ),
      ).toBeNull();
    });

    it('keeps closedReason and resolvedAt consistent with the application status', async () => {
      expect(
        await sqlState(`UPDATE application SET status = 'CLOSED', resolved_at = now()
                        WHERE application_id = '${ID.applications.anToOrbitPending}'`),
      ).toBe('23514');
      expect(
        await sqlState(`UPDATE application SET status = 'REJECTED'
                        WHERE application_id = '${ID.applications.anToOrbitPending}'`),
      ).toBe('23514');
      expect(
        await sqlState(`UPDATE application SET status = 'CLOSED', closed_reason = 'ALREADY_IN_TEAM', resolved_at = now()
                        WHERE application_id = '${ID.applications.anToOrbitPending}'`),
      ).toBeNull();
    });

    it('only attaches a CV owned by the applicant', async () => {
      expect(
        await sqlState(`UPDATE application SET cv_id = '${ID.cvs.chiCurrent}'
                        WHERE application_id = '${ID.applications.anToOrbitPending}'`),
      ).toBe('23503');
    });

    it('keeps at most one current CV per profile', async () => {
      expect(
        await sqlState(
          `INSERT INTO cv_document (cv_id, user_id, object_key, file_name, size_bytes)
           VALUES ('${uuid(10)}', '${ID.users.an}', 'cv/test/${uuid(10)}.pdf', 'x.pdf', 1000)`,
        ),
      ).toBe('23505');
      expect(
        await sqlState(
          `INSERT INTO cv_document (cv_id, user_id, object_key, file_name, size_bytes)
           VALUES ('${uuid(11)}', '${ID.users.binh}', 'cv/test/${uuid(11)}.pdf', 'x.pdf', 5000001)`,
        ),
      ).toBe('23514');
    });

    it('keeps the normalized official URL unique among pending and verified records only', async () => {
      const insert = (n: number, status: string, extra = '') =>
        `INSERT INTO competition (competition_id, title, organizer_name, category, official_url,
           normalized_official_url, verification_status${extra ? ', review_reason' : ''})
         VALUES ('${uuid(n)}', 'Dup', 'Org', 'TECHNOLOGY', 'https://icpc.global/', 'https://icpc.global/',
           '${status}'${extra ? `, '${extra}'` : ''})`;
      expect(await sqlState(insert(12, 'PENDING_VERIFICATION'))).toBe('23505');
      expect(await sqlState(insert(13, 'REJECTED', 'Trùng nguồn'))).toBeNull();
    });

    it('requires a merge target exactly for MERGED and a reason exactly for REJECTED', async () => {
      expect(
        await sqlState(`UPDATE competition SET verification_status = 'MERGED'
                        WHERE competition_id = '${ID.competitions.pendingGreenIdeas}'`),
      ).toBe('23514');
      expect(
        await sqlState(`UPDATE competition SET verification_status = 'REJECTED'
                        WHERE competition_id = '${ID.competitions.pendingGreenIdeas}'`),
      ).toBe('23514');
    });

    it('rejects availability with a minimum above the maximum', async () => {
      expect(
        await sqlState(`UPDATE user_profile SET min_hours_per_week = 20, max_hours_per_week = 10
                        WHERE user_id = '${ID.users.an}'`),
      ).toBe('23514');
    });
  });
});
