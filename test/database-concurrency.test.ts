/**
 * Hai giao dịch chạy đồng thời trên PostgreSQL: mẫu cho giao dịch duyệt đơn (MVP-CONTRACT, ca tranh suất cuối).
 *
 * Mỗi ca mở hai kết nối A và B. A giữ khóa chưa commit, B chạy tới khi bị chặn (kiểm tra qua pg_stat_activity),
 * rồi A commit và B tiếp tục. Thứ tự vì vậy xác định, không phụ thuộc thời gian chờ.
 * Dữ liệu tạm dùng ID 99999999-…-0001xx và được xóa trong finally; dữ liệu seed không đổi.
 */
import 'dotenv/config';

import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { seedDemoData } from '../prisma/demo-seed.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const url = process.env.DATABASE_URL;
const uuid = (n: number) => `99999999-0000-4000-8000-${String(100 + n).padStart(12, '0')}`;

const TEMP_POST = uuid(1);
const AN_APP = uuid(2);
const GIANG_APP = uuid(3);

type Outcome = 'ACCEPTED' | 'POST_FILLED';

/**
 * Giao dịch duyệt đơn theo cách khuyến nghị (chưa commit; người gọi quyết định COMMIT/ROLLBACK):
 * khóa dòng bài bằng FOR UPDATE, kiểm tra còn suất, tăng slots_filled và chuyển FILLED trong cùng câu UPDATE,
 * chấp nhận đơn rồi tạo membership.
 */
async function approve(client: pg.Client, applicationId: string, membershipId: string): Promise<Outcome> {
  const { rows } = await client.query<{
    post_id: string;
    applicant_id: string;
    team_id: string;
    competition_id: string;
    slots_filled: number;
    slots_total: number;
    status: string;
  }>(
    `SELECT p.post_id, a.applicant_id, t.team_id, t.competition_id, p.slots_filled, p.slots_total, p.status
       FROM application a
       JOIN recruitment_post p ON p.post_id = a.post_id
       JOIN team t ON t.team_id = p.team_id
      WHERE a.application_id = $1
        FOR UPDATE OF p`,
    [applicationId],
  );
  const row = rows[0]!;
  if (row.status !== 'OPEN' || row.slots_filled >= row.slots_total) return 'POST_FILLED';

  await client.query(
    `UPDATE recruitment_post
        SET slots_filled = slots_filled + 1,
            status = CASE WHEN slots_filled + 1 = slots_total THEN 'FILLED'::post_status ELSE status END
      WHERE post_id = $1`,
    [row.post_id],
  );
  await client.query(`UPDATE application SET status = 'ACCEPTED', resolved_at = now() WHERE application_id = $1`, [
    applicationId,
  ]);
  await client.query(
    `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role, application_id)
     VALUES ($1, $2, $3, $4, 'MEMBER', $5)`,
    [membershipId, row.team_id, row.competition_id, row.applicant_id, applicationId],
  );
  return 'ACCEPTED';
}

describe.runIf(Boolean(url))('concurrent transactions', () => {
  let db: pg.Client;
  let a: pg.Client;
  let b: pg.Client;
  let bPid: number;

  const connect = async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    // Không để test treo nếu khóa không được nhả.
    await client.query(`SET lock_timeout = '5s'`);
    return client;
  };

  /** Chờ tới khi B đang đợi khóa, để chắc chắn hai giao dịch thực sự chồng nhau. */
  async function waitUntilBlocked(pid: number) {
    for (let i = 0; i < 100; i++) {
      const { rows } = await db.query<{ wait_event_type: string | null }>(
        'SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1',
        [pid],
      );
      if (rows[0]?.wait_event_type === 'Lock') return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`backend ${pid} never waited for a lock`);
  }

  /** SQLSTATE của lỗi, hoặc giá trị trả về nếu thành công. */
  const settle = <T>(promise: Promise<T>) =>
    promise.then(
      (value) => value,
      (error: { code?: string }) => error.code ?? 'unknown',
    );

  beforeAll(async () => {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
    await seedDemoData(prisma);
    await prisma.$disconnect();
    db = await connect();
    a = await connect();
    b = await connect();
    bPid = (await b.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
  });

  afterEach(async () => {
    await a.query('ROLLBACK');
    await b.query('ROLLBACK');
    await db.query(`DELETE FROM team_membership WHERE membership_id::text LIKE '99999999-%'`);
    await db.query(`DELETE FROM recruitment_post WHERE post_id = $1`, [TEMP_POST]);
    await db.query(`DELETE FROM chat_request WHERE request_id::text LIKE '99999999-%'`);
    await db.query(`DELETE FROM idempotency_record WHERE idempotency_key::text LIKE '99999999-%'`);
  });

  afterAll(async () => {
    await Promise.all([db, a, b].map((client) => client?.end()));
  });

  /** Bài tạm của Nova với 1 suất và hai đơn PENDING (An, Giang); cả hai chưa ở đội nào của Imagine Cup. */
  async function createLastSeatPost() {
    await db.query(
      `INSERT INTO recruitment_post (post_id, team_id, role, slots_total, description, commitment_mode,
         min_hours_per_week, max_hours_per_week, closes_at)
       VALUES ($1, $2, 'Suất cuối', 1, 'Bài tạm cho test đồng thời', 'ONLINE', 1, 2, now() + interval '1 day')`,
      [TEMP_POST, ID.teams.nova],
    );
    await db.query(
      `INSERT INTO application (application_id, post_id, applicant_id, status)
       VALUES ($1, $3, $4, 'PENDING'), ($2, $3, $5, 'PENDING')`,
      [AN_APP, GIANG_APP, TEMP_POST, ID.users.an, ID.users.giang],
    );
  }

  it('accepts only one of two approvals racing for the last seat (FOR UPDATE)', async () => {
    await createLastSeatPost();

    await a.query('BEGIN');
    expect(await approve(a, AN_APP, uuid(10))).toBe('ACCEPTED');

    await b.query('BEGIN');
    const second = settle(approve(b, GIANG_APP, uuid(11)));
    await waitUntilBlocked(bPid);

    await a.query('COMMIT');
    // B đọc lại dòng bài sau khi A commit: bài đã FILLED, nên trả POST_FILLED thay vì ghi.
    expect(await second).toBe('POST_FILLED');
    await b.query('COMMIT');

    const { rows } = await db.query<{ slots_filled: number; status: string; members: string }>(
      `SELECT slots_filled, status,
              (SELECT count(*) FROM team_membership WHERE application_id IN ($2, $3)) AS members
         FROM recruitment_post WHERE post_id = $1`,
      [TEMP_POST, AN_APP, GIANG_APP],
    );
    expect(rows[0]).toEqual({ slots_filled: 1, status: 'FILLED', members: '1' });
  });

  it('still blocks overfilling without FOR UPDATE, through the slots CHECK (23514)', async () => {
    await createLastSeatPost();
    // Cách viết thiếu khóa: chỉ dựa vào UPDATE nguyên tử. Lượt sau vẫn bị CHECK chặn, nhưng API nhận lỗi
    // 23514 thay vì quyết định POST_FILLED rõ ràng, nên giao dịch duyệt vẫn nên khóa dòng bài trước.
    const fill = `UPDATE recruitment_post
                     SET slots_filled = slots_filled + 1,
                         status = CASE WHEN slots_filled + 1 = slots_total THEN 'FILLED'::post_status ELSE status END
                   WHERE post_id = '${TEMP_POST}'`;

    await a.query('BEGIN');
    await a.query(fill);

    await b.query('BEGIN');
    const second = settle(b.query(fill));
    await waitUntilBlocked(bPid);

    await a.query('COMMIT');
    expect(await second).toBe('23514');
  });

  it('lets a user join at most one team per competition when two captains accept at once (23505)', async () => {
    // An có đơn PENDING vào Nova và Orbit, cùng Imagine Cup. Hai trưởng đội duyệt cùng lúc.
    const join = (membershipId: string, teamId: string, applicationId: string) =>
      `INSERT INTO team_membership (membership_id, team_id, competition_id, user_id, role, application_id)
       VALUES ('${membershipId}', '${teamId}', '${ID.competitions.imagineCup}', '${ID.users.an}', 'MEMBER',
               '${applicationId}')`;

    await a.query('BEGIN');
    await a.query(join(uuid(20), ID.teams.nova, ID.applications.anToNovaMobilePending));

    await b.query('BEGIN');
    const second = settle(b.query(join(uuid(21), ID.teams.orbit, ID.applications.anToOrbitPending)));
    await waitUntilBlocked(bPid);

    await a.query('COMMIT');
    // B chờ index unique một phần của A, rồi thất bại khi A commit. API đóng đơn Orbit với ALREADY_IN_TEAM.
    expect(await second).toBe('23505');
  });

  it('keeps one pending chat request when two users send to each other at once (23505)', async () => {
    // Khánh và Sơn chưa có yêu cầu nào. Hai người bấm gửi cùng lúc theo hai chiều.
    const send = (requestId: string, sender: string, recipient: string) =>
      `INSERT INTO chat_request (request_id, sender_id, recipient_id, opening_text)
       VALUES ('${requestId}', '${sender}', '${recipient}', 'Chào bạn')`;

    await a.query('BEGIN');
    await a.query(send(uuid(30), ID.users.khanh, ID.users.son));

    await b.query('BEGIN');
    const second = settle(b.query(send(uuid(31), ID.users.son, ID.users.khanh)));
    await waitUntilBlocked(bPid);

    await a.query('COMMIT');
    // API trả CHAT_REQUEST_PENDING kèm ID yêu cầu đang chờ của cặp.
    expect(await second).toBe('23505');
  });

  it('stores one idempotency record when a message is retried during the first request (23505)', async () => {
    // Gửi lại cùng Idempotency-Key trong khi request đầu chưa commit: request sau chờ khóa chính,
    // rồi nhận 23505 và trả lại tin nhắn đã tạo (200) thay vì tạo tin thứ hai.
    const remember = `INSERT INTO idempotency_record
        (user_id, method, request_path, idempotency_key, request_hash, result_kind, result_id, expires_at)
      VALUES ('${ID.users.chi}', 'POST', '/v1/conversations/${ID.conversations.novaTeam}/messages', '${uuid(40)}',
              'sha256:retry', 'MESSAGE', '${uuid(41)}', now() + interval '24 hours')`;

    await a.query('BEGIN');
    await a.query(remember);

    await b.query('BEGIN');
    const retry = settle(b.query(remember));
    await waitUntilBlocked(bPid);

    await a.query('COMMIT');
    expect(await retry).toBe('23505');
  });
});
