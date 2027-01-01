import { useState } from 'react';
import { Keyboard } from 'react-native';
import { containsBlockedLink } from '../../features/community/linkCheck';
import { CHAT_BODY_MAX, chatLength } from '../../features/friendLeague/chat';
import { useChatSender } from '../../features/friendLeague/useLeagueChat';
import { useCommunityWrite } from '../community/useCommunityWrite';

/**
 * The words being written for a room. The community's rules hold here too:
 * they are agreed to before the first message, and a restricted member only
 * reads. `ready` false: nothing is asked of the server yet. `initial`: words
 * to start with; brought to a room that is already open, they fill an empty
 * input only.
 */
export function useChatComposer(userId: string | null, leagueId: string, { initial = '', ready = true }: { initial?: string; ready?: boolean } = {}) {
  const write = useCommunityWrite(ready ? userId : null, '채팅');
  const sender = useChatSender(userId, leagueId, write.handleWriteError);
  const [text, setText] = useState(initial);
  const [brought, setBrought] = useState(initial);
  if (initial !== brought) {
    setBrought(initial);
    if (initial && !text.trim()) setText(initial);
  }
  const [refused, setRefused] = useState<string | null>(null);
  const tooLong = chatLength(text) > CHAT_BODY_MAX;

  const change = (value: string) => { setText(value); setRefused(null); write.clearNotice(); };
  /** Runs `action` once the member may write (after agreeing to the rules the first time). */
  const allow = (action: () => void) => {
    if (write.gate.kind === 'rules') Keyboard.dismiss();
    write.requireWrite(action);
  };
  const submit = (sent?: () => void) => {
    const body = text.trim();
    if (!body || tooLong) return;
    if (containsBlockedLink(body)) { setRefused('링크나 오픈채팅·메신저 주소는 보낼 수 없어요.'); return; }
    allow(() => { sender.send({ body }); setText(''); sent?.(); });
  };
  return {
    text, change, submit, allow, sender, rulesSheet: write.rulesSheet,
    empty: !text.trim(),
    restricted: write.gate.kind === 'restricted' ? write.gate.message : null,
    notice: tooLong ? `한 번에 ${CHAT_BODY_MAX}자까지 보낼 수 있어요.` : refused ?? write.notice,
  };
}
