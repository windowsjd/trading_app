import type { CommunityReasonCode } from '../community/api';
import { tradeText, type ChatMessage } from './chat.ts';
import type { LeagueMember } from './dto.ts';

/** What is reported: one message (words, photos or a shared trade) or a member. */
export type LeagueReportTarget = { kind: 'message'; message: ChatMessage } | { kind: 'member'; member: LeagueMember };

/** The community's seven reasons (backend CommunityModerationReason), in a chat's words. */
export const LEAGUE_REPORT_REASONS: ReadonlyArray<{ code: CommunityReasonCode; label: string; note?: string }> = [
  { code: 'AD_SPAM', label: '광고·리딩방', note: '리딩방 홍보, 외부 채팅방 유도' },
  { code: 'ABUSE', label: '욕설·비방' },
  { code: 'FLOOD', label: '도배' },
  { code: 'PERSONAL_INFO', label: '개인정보 노출' },
  { code: 'ILLEGAL_OR_SOLICITATION', label: '불법·종목 선동' },
  { code: 'INAPPROPRIATE_MEDIA', label: '부적절한 사진' },
  { code: 'OTHER', label: '기타' },
];
export const REPORT_NOTE_MAX = 200;

/** Someone in the room I can report or block; null: my own message, or its sender's account is gone. */
export function otherSender({ sender }: ChatMessage): { memberId: string; nickname: string } | null {
  return sender && !sender.isMe && sender.memberId ? { memberId: sender.memberId, nickname: sender.nickname } : null;
}

const MESSAGE_KIND = { text: '메시지', photo: '사진', trade: '매매 공유', system: '메시지' } as const;

/** The reported person, whether they can still be blocked, and the lines that say what is reported. */
export function reportSubject(target: LeagueReportTarget) {
  if (target.kind === 'member') {
    const { member } = target;
    return { nickname: member.nickname, canBlock: member.blockId === null, label: '신고할 멤버', text: member.nickname, photos: [] };
  }
  const { message } = target;
  const nickname = message.sender?.nickname ?? '';
  return {
    nickname, canBlock: otherSender(message) !== null, label: `${nickname}님의 ${MESSAGE_KIND[message.kind]}`,
    text: [message.trade && tradeText(message.trade), message.body].filter(Boolean).join('\n'), photos: message.photos,
  };
}
