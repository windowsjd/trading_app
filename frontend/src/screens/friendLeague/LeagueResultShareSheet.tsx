import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from '../../theme/native';
import { primaryGradient, semantic } from '../../theme/tokens';
import SegmentedControl from '../../components/common/SegmentedControl';
import LeagueResultCard from '../../components/share/LeagueResultCard';
import { ShareCardAction, ShareCardPreview, ShareCardStatus, useShareCard } from '../../components/share/ShareCardSheet';
import type { LeagueResultDto } from '../../features/friendLeague/dto';
import { canShareMine, resultCard, resultCardSpoken, type ResultCardScope } from '../../features/friendLeague/result';
import { openShareSheet, type CapturedShareImage } from '../../features/share/shareImage';
import LeagueIcon from './LeagueIcon';
import { LeagueButton } from './LeagueParts';
import LeagueSheet from './LeagueSheet';

const shareResult = (image: CapturedShareImage) => openShareSheet(image, '결과 공유');

/** 21 결과 공유: the finished league as a picture, for everyone's places or for mine alone. */
export default function LeagueResultShareSheet({ visible, data, onClose }: { visible: boolean; data: LeagueResultDto; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <LeagueSheet testID="league-result-share" title="결과 공유" visible={visible} dismissible={!busy} onClose={onClose}>
      {/* Opened again it starts over: the picture, the choice and what the last action came to. */}
      {visible ? <ShareBody data={data} onBusyChange={setBusy} /> : null}
    </LeagueSheet>
  );
}

function ShareBody({ data, onBusyChange }: { data: LeagueResultDto; onBusyChange: (busy: boolean) => void }) {
  const [scope, setScope] = useState<ResultCardScope>('all');
  const card = useMemo(() => resultCard(data, scope), [data, scope]);
  const shared = useShareCard({ contentKey: JSON.stringify(card), complete: true, onBusyChange, share: shareResult });
  const { running, ready, clearStatus } = shared;
  const mine = canShareMine(data.standings);
  const choose = useCallback((next: ResultCardScope) => { setScope(next); clearStatus(); }, [clearStatus]);
  return (
    <View testID="league-result-share-body" style={{ gap: 14, paddingBottom: 8 }}>
      <ShareCardPreview card={shared} testID="league-result-share-preview" label={resultCardSpoken(card)}>
        {(props) => <LeagueResultCard {...props} card={card} />}
      </ShareCardPreview>
      <SegmentedControl testID="league-result-share-scope" accessibilityLabel="카드에 넣을 순위" value={scope} onChange={(next) => { if (!running) choose(next); }}
        options={[
          { key: 'all', label: '전체 순위', testID: 'league-result-share-all', disabled: !!running },
          { key: 'mine', label: '내 순위만', testID: 'league-result-share-mine', disabled: !!running || !mine },
        ]} />
      <View style={{ gap: 8 }}>
        <LeagueButton testID="league-result-share-open" label="공유하기" accessibilityHint="공유할 앱 선택" leadingIcon={<LeagueIcon name="share" size={20} color={primaryGradient.foreground} />}
          state={running === 'share' ? 'loading' : !ready || running ? 'disabled' : 'enabled'} onPress={() => void shared.run('share')} />
        <ShareCardAction card={shared} action="save" testID="league-result-share-save" />
      </View>
      <ShareCardStatus card={shared} testID="league-result-share" />
      <Text testID="league-result-share-note" style={{ fontSize: 13, lineHeight: 20, color: semantic.secondary }}>
        {mine ? '내 순위만을 고르면 친구 이름이 보이지 않아요.' : '나는 순위에 없어서 전체 순위만 공유할 수 있어요.'}
      </Text>
    </View>
  );
}
