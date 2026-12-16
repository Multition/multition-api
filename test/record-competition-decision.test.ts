import 'dotenv/config';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { recordCompetitionDecisionNotifications } from '../src/notifications/record-competition-decision.js';
import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';
import { cleanupTeamFixture, createTeamFixture, type TeamFixture } from './helpers/team.js';

describe.runIf(Boolean(process.env.DATABASE_URL))('recordCompetitionDecisionNotifications', () => {
  let api: TestApi;
  let profiles: string[] = [];
  let admin: string;
  const teams: TeamFixture[] = [];

  beforeAll(async () => {
    api = await startApi();
    [admin] = await createProfiles(api.database, 1, 'Decision admin') as [string];
    profiles.push(admin);
  });

  afterAll(async () => {
    if (!api) return;
    try {
      for (const team of teams) await cleanupTeamFixture(api.database, team);
      await cleanupProfiles(api.database, profiles);
    } finally {
      await api.close();
    }
  });

  async function newTeam() {
    const [captain] = await createProfiles(api.database, 1, 'Decision captain') as [string];
    profiles.push(captain);
    const team = await createTeamFixture(api.database, captain, []);
    teams.push(team);
    return { team, captain };
  }

  /** Bài CLOSED để không lên Search; `minutesLater` sau bài của fixture. */
  async function addPost(team: TeamFixture, minutesLater: number) {
    const base = await api.database.recruitmentPost.findUniqueOrThrow({ where: { id: team.postId } });
    const post = await api.database.recruitmentPost.create({
      data: {
        teamId: team.teamId, role: 'Later role', slotsTotal: 1, description: 'Later post', commitmentMode: 'ONLINE',
        minHoursPerWeek: 1, maxHoursPerWeek: 5, closesAt: base.closesAt, status: 'CLOSED',
        createdAt: new Date(base.createdAt.getTime() + minutesLater * 60_000),
      },
    });
    return post.id;
  }

  const record = (teamIds: string[], type: 'COMPETITION_VERIFIED' | 'COMPETITION_REJECTED' | 'COMPETITION_MERGED' = 'COMPETITION_VERIFIED') =>
    api.database.$transaction((tx) => recordCompetitionDecisionNotifications(tx, { teamIds, type, actorId: admin }));

  it('notifies the current captain about the latest post', async () => {
    const { team, captain } = await newTeam();
    const latest = await addPost(team, 5);
    expect(await record([team.teamId])).toBe(1);
    const rows = await api.database.notification.findMany({ where: { recipientId: captain } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'COMPETITION_VERIFIED', recruitmentPostId: latest, actorId: admin });
  });

  it('writes once per team and decision', async () => {
    const { team } = await newTeam();
    expect(await record([team.teamId], 'COMPETITION_REJECTED')).toBe(1);
    expect(await record([team.teamId], 'COMPETITION_REJECTED')).toBe(0);
  });

  it('covers several teams and skips teams without a post', async () => {
    const [first, second, empty] = [await newTeam(), await newTeam(), await newTeam()];
    await api.database.recruitmentPost.deleteMany({ where: { teamId: empty.team.teamId } });
    expect(await record([first.team.teamId, second.team.teamId, empty.team.teamId], 'COMPETITION_MERGED')).toBe(2);
    expect(await api.database.notification.count({ where: { recipientId: empty.captain } })).toBe(0);
  });

  it('follows a captain change', async () => {
    const { team, captain: former } = await newTeam();
    const [next] = await createProfiles(api.database, 1, 'Decision next captain') as [string];
    profiles.push(next);
    await api.database.$executeRaw`
      UPDATE team_membership SET ended_at = GREATEST(now(), joined_at)
      WHERE team_id = ${team.teamId}::uuid AND user_id = ${former}::uuid`;
    await api.database.teamMembership.create({
      data: { teamId: team.teamId, competitionId: team.competitionId, userId: next, role: 'CAPTAIN' },
    });
    expect(await record([team.teamId])).toBe(1);
    expect(await api.database.notification.count({ where: { recipientId: next } })).toBe(1);
    expect(await api.database.notification.count({ where: { recipientId: former } })).toBe(0);
  });
});
