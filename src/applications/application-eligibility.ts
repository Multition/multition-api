import type { Prisma } from '../generated/prisma/client.js';

export const applicationBlockingResubmission = {
  NOT: {
    OR: [
      { status: 'WITHDRAWN' },
      { status: 'ACCEPTED', membership: { is: { endedAt: { not: null } } } },
      { status: 'CLOSED', closedReason: 'ALREADY_IN_TEAM' },
    ],
  },
} satisfies Prisma.ApplicationWhereInput;
