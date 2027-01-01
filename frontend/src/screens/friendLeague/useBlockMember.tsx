import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { blockUser } from '../../features/blocks/api';
import { refreshAfterBlock } from '../../features/blocks/refreshAfterBlock';
import { LeagueConfirm, useLast } from './LeagueActions';

type Person = { memberId: string; nickname: string };

/** 차단하기 of someone in the league: its question, and what every screen shows of them read again. */
export function useBlockMember(leagueId: string) {
  const client = useQueryClient();
  const [person, setPerson] = useState<Person | null>(null);
  const shown = useLast(person);
  const block = useMutation({
    mutationFn: ({ memberId }: Person) => blockUser({ leagueId, memberId }),
    retry: false,
    onSuccess: () => { setPerson(null); refreshAfterBlock(client); },
  });
  return {
    ask: (next: Person) => { block.reset(); setPerson(next); },
    question: (
      <LeagueConfirm testID="league-block" visible={!!person} danger={false} title={`${shown?.nickname ?? ''}님을 차단할까요?`} confirmLabel="차단하기"
        message="이 사람의 메시지와 글이 나에게만 보이지 않아요. 친구라면 친구 관계도 끝나요. 상대에게는 알리지 않아요."
        busy={block.isPending} error={block.isError ? block.error : undefined} onClose={() => setPerson(null)} onConfirm={() => { if (person) block.mutate(person); }} />
    ),
  };
}
