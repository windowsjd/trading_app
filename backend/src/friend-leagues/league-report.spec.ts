jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: {
    ...jest.requireActual<object>('@prisma/client/runtime/client'),
    TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' },
  },
}));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { HttpException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '../operator/operator.guard';
import { LeagueReportAdminService } from './league-report-admin.service';
import { AdminLeagueReportsController } from './league-report-admin.controller';
import { parseLeagueReport } from './league-report.service';

const codeOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return (
      (error as HttpException).getResponse() as { error: { code: string } }
    ).error.code;
  }
  return 'NOTHING';
};

describe('parseLeagueReport', () => {
  it('takes one message or one member, a reason and an optional note', () => {
    expect(
      parseLeagueReport({ messageId: 'm1', reason: 'AD_SPAM', note: ' 광고 ' }),
    ).toEqual({
      messageId: 'm1',
      memberId: null,
      reason: 'AD_SPAM',
      note: '광고',
      block: false,
    });
    expect(
      parseLeagueReport({
        messageId: null,
        memberId: 'x1',
        reason: 'OTHER',
        note: '   ',
        block: true,
      }),
    ).toEqual({
      messageId: null,
      memberId: 'x1',
      reason: 'OTHER',
      note: null,
      block: true,
    });
  });

  it('refuses anything else', () => {
    const valid = { messageId: 'm1', reason: 'ABUSE' };
    for (const input of [
      {},
      { reason: 'ABUSE' },
      { ...valid, memberId: 'x1' },
      { ...valid, messageId: 7 },
      { ...valid, reason: 'RUDE' },
      { ...valid, note: 5 },
      { ...valid, note: 'ㅁ'.repeat(201) },
      { ...valid, block: 'true' },
    ])
      expect(codeOf(() => parseLeagueReport(input))).toBe(
        'INVALID_FRIEND_LEAGUE_REPORT',
      );
  });
});

describe('the console', () => {
  it('is open to administrators only', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminLeagueReportsController),
    ).toEqual([AdminGuard]);
  });

  it('still lists a settled report whose content has left', async () => {
    const row = {
      id: 'r1',
      leagueId: 'l1',
      target: 'message',
      messageId: null,
      reportedUserId: 'minsu',
      reason: 'ABUSE',
      note: null,
      evidence: { leagueName: '주식 처음방', nickname: '민수', messages: [] },
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
      resolvedAt: new Date('2026-10-02T00:00:00.000Z'),
      message: null,
    };
    const tx = {
      friendLeagueReport: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([row]),
        groupBy: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'r1' }]),
    };
    const recordSuccess = jest.fn().mockRejectedValue(new Error('audit'));
    const service = new LeagueReportAdminService(
      { $transaction: (work: (tx: unknown) => unknown) => work(tx) } as never,
      { recordSuccess } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    // The audit row is best effort for a read.
    const { data } = await service.list({ userId: 'admin', role: 'admin' });
    expect(recordSuccess).toHaveBeenCalledTimes(1);
    expect(data.reports).toEqual([
      {
        id: 'r1',
        target: 'message',
        reason: { code: 'ABUSE', label: '욕설·비방' },
        note: null,
        createdAt: '2026-10-01T00:00:00.000Z',
        resolvedAt: '2026-10-02T00:00:00.000Z',
        messageState: 'gone',
        leagueName: '주식 처음방',
        nickname: '민수',
        targetReportCount: 1,
        excerpt: null,
        photoCount: 0,
        trade: null,
      },
    ]);
  });
});
