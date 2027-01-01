jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));
import {
  chatMessageView,
  type ChatReader,
  type MessageRow,
  parseChatTrade,
} from './chat.views';

const at = new Date('2026-12-31T03:00:00.000Z');
const row = (overrides: Partial<MessageRow> = {}): MessageRow => ({
  id: 'm1',
  leagueId: 'l1',
  seq: 7,
  kind: 'text',
  body: '안녕',
  senderUserId: 'minsu',
  clientRequestId: 'request-1',
  systemEvent: null,
  systemData: null,
  tradeData: null,
  createdAt: at,
  deletedAt: null,
  sender: { nickname: '민수', profileImageUrl: null },
  subject: null,
  object: null,
  photos: [],
  ...overrides,
});
const reader = (userId: string, ...blocked: string[]): ChatReader => ({
  userId,
  blocked: new Set(blocked),
});
const context = {
  memberIds: new Map([['minsu', 'member-minsu']]),
  photoUrl: (key: string) => `https://cdn.example/${key}`,
};
const view = (message: MessageRow, who = reader('mic')) =>
  chatMessageView(message, who, context);

describe('chatMessageView', () => {
  it('names a sender by membership and never by user id', () => {
    const shown = view(row());
    expect(shown).toMatchObject({
      state: 'shown',
      body: '안녕',
      sender: { memberId: 'member-minsu', nickname: '민수', isMe: false },
      clientRequestId: null,
    });
    expect(JSON.stringify(shown).includes('"minsu"')).toBe(false);
    // The writer's own copy says which of their sends it is.
    expect(view(row(), reader('minsu'))).toMatchObject({
      sender: { isMe: true },
      clientRequestId: 'request-1',
    });
  });

  it('hides everything of a blocked sender, from that reader only', () => {
    const message = row({
      kind: 'photo',
      body: null,
      photos: [{ objectKey: 'league-images/a.jpg', width: 10, height: 20 }],
    });
    const blocked = view(message, reader('mic', 'minsu'));
    expect(blocked).toEqual({
      messageId: 'm1',
      seq: 7,
      kind: 'photo',
      sentAt: at.toISOString(),
      state: 'blocked',
      sender: null,
      clientRequestId: null,
      body: null,
      photos: [],
      trade: null,
      system: null,
    });
    expect(view(message, reader('hana')).photos).toEqual([
      {
        url: 'https://cdn.example/league-images/a.jpg',
        width: 10,
        height: 20,
      },
    ]);
  });

  it('keeps the place of a deleted message without its content', () => {
    // A photo row stays while a report is open; the room no longer gets it.
    expect(
      view(
        row({
          kind: 'photo',
          body: null,
          deletedAt: at,
          photos: [{ objectKey: 'league-images/a.jpg', width: 1, height: 1 }],
        }),
      ),
    ).toMatchObject({
      state: 'deleted',
      body: null,
      photos: [],
      sender: { nickname: '민수' },
    });
    expect(
      view(row({ senderUserId: null, sender: null, body: 'evidence' })),
    ).toMatchObject({
      state: 'deleted',
      body: null,
      sender: { nickname: '탈퇴한 회원', memberId: null },
    });
  });

  it('shows a shared trade with its return and nothing else', () => {
    const asset = {
      market: 'KRX',
      symbol: '005930',
      name: 'Samsung Electronics',
    };
    const trade = {
      market: 'spot',
      asset: { ...asset, price: '86100' },
      action: '매도',
      returnRate: '2.40',
      amount: '9999999',
    };
    expect(view(row({ kind: 'trade', body: null, tradeData: trade }))).toEqual(
      expect.objectContaining({
        trade: {
          market: 'spot',
          asset,
          action: '매도',
          returnRate: '2.40',
        },
      }),
    );
    expect(parseChatTrade({ ...trade, market: 'bond' })).toBeNull();
    expect(parseChatTrade({ ...trade, returnRate: 2.4 })).toBeNull();
    expect(parseChatTrade({ ...trade, asset: '삼성전자' })).toBeNull();
    expect(parseChatTrade(null)).toBeNull();
  });

  it('writes a system line by name, also about someone who left the app', () => {
    const line = row({
      kind: 'system',
      senderUserId: null,
      sender: null,
      clientRequestId: null,
      body: null,
      systemEvent: 'leader_changed',
      subject: { nickname: '민수' },
      object: { nickname: 'mic' },
    });
    // A block does not change who leads.
    expect(view(line, reader('mic', 'minsu'))).toMatchObject({
      state: 'shown',
      sender: null,
      system: { event: 'leader_changed', subject: '민수', object: 'mic' },
    });
    expect(
      view({
        ...line,
        systemEvent: 'round_started',
        subject: null,
        object: null,
        systemData: { roundNo: 2, endDate: '2027-01-24' },
      }).system,
    ).toEqual({
      event: 'round_started',
      subject: null,
      object: null,
      endDate: '2027-01-24',
    });
  });
});
