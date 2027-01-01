import React from 'react';
import { Text, View } from '../../theme/native';
import { fitFontSize } from '../../features/share/tradeShareDisplay';
import type { ResultCard } from '../../features/friendLeague/result';
import { rateDirection } from '../../features/friendLeague/rules';
import ShareCardFrame, { CARD_INK, cardScale, SHARE_CARD_COLORS, type ShareCardProps } from './ShareCardFrame';

const { white: WHITE, soft: SOFT, subtle: SUBTLE } = CARD_INK;
/** The rows of 전체 순위, one every 88 units; my own lies on a band. */
const ROW = { top: 676, height: 84, step: 88, edge: 72, inset: 108, name: 190, font: 46 } as const;
const MINE = '#0b2f66';
/** Beside the whale. */
const TITLE_WIDTH = 500;
const TONE = { rise: SHARE_CARD_COLORS.profit, fall: SHARE_CARD_COLORS.loss, flat: SHARE_CARD_COLORS.neutral } as const;

/** 21: a finished league as a picture — everyone's places, or mine alone without any other name. */
export default function LeagueResultCard({ card, width, onReadinessChange, cardRef, testID = 'league-card' }: ShareCardProps & { card: ResultCard }) {
  const { u, text } = cardScale(width);
  // A name too long for one line even at its smallest size takes two; they end where one line would.
  const lines = fitFontSize(card.leagueName, TITLE_WIDTH, 62, 1) < 40 ? 2 : 1;
  const titleSize = lines === 1 ? fitFontSize(card.leagueName, TITLE_WIDTH, 62, 40) : fitFontSize(card.leagueName, TITLE_WIDTH * 1.8, 52, 34);
  const nameWidth = 1080 - ROW.name - ROW.inset;
  return (
    <ShareCardFrame width={width} cardRef={cardRef} testID={testID} invite="친구랑 가상트레이딩 리그 해보세요!" onReadinessChange={onReadinessChange}>
      <View style={{ position: 'absolute', left: u(ROW.edge), bottom: u(1920 - 406), width: u(TITLE_WIDTH) }}>
        <Text testID={`${testID}-league`} allowFontScaling={false} numberOfLines={lines} style={text(titleSize, WHITE, '800')}>{card.leagueName}</Text>
      </View>
      <View style={{ position: 'absolute', left: u(ROW.edge), top: u(416) }}>
        <Text testID={`${testID}-kind`} allowFontScaling={false} style={text(34, SOFT, '500')}>{card.mine ? '2주 리그 내 순위' : '2주 리그 최종 순위'}</Text>
        <Text testID={`${testID}-period`} allowFontScaling={false} style={text(30, SOFT, '400', { marginTop: u(13) })}>{card.period}</Text>
      </View>

      {card.mine ? (
        <View style={{ position: 'absolute', left: u(ROW.inset), right: u(ROW.inset), top: u(690) }}>
          <Text testID={`${testID}-nickname`} allowFontScaling={false} numberOfLines={1} style={text(fitFontSize(card.mine.row.nickname, 864, 58, 34), SUBTLE, '700')}>{card.mine.row.nickname}</Text>
          <Text testID={`${testID}-place`} allowFontScaling={false} numberOfLines={1} style={text(fitFontSize(card.mine.place, 864, 104, 72), WHITE, '800', { marginTop: u(14) })}>{card.mine.place}</Text>
          <Text testID={`${testID}-rate`} allowFontScaling={false} numberOfLines={1}
            style={text(fitFontSize(card.mine.row.rate, 864, 136, 80), TONE[rateDirection(card.mine.row.returnRate)], '800', { marginTop: u(10), fontVariant: ['tabular-nums'] })}>{card.mine.row.rate}</Text>
        </View>
      ) : (
        <View style={{ position: 'absolute', left: u(ROW.edge), right: u(ROW.edge), top: u(ROW.top) }}>
          {card.rows.map((row) => {
            const rateWidth = Math.ceil([...row.rate].length * ROW.font * 0.62);
            const nameRoom = nameWidth - rateWidth - 24;
            return (
              <View key={row.entryId} testID={`${testID}-row-${row.entryId}`} style={{ height: u(ROW.height), marginBottom: u(ROW.step - ROW.height), borderRadius: u(20), flexDirection: 'row', alignItems: 'center',
                paddingHorizontal: u(ROW.inset - ROW.edge), backgroundColor: row.isMe ? MINE : undefined }}>
                <Text allowFontScaling={false} numberOfLines={1} style={text(row.rank > 9 ? 40 : ROW.font, WHITE, '800', { width: u(ROW.name - ROW.inset) })}>{row.rank}</Text>
                <Text allowFontScaling={false} numberOfLines={1} ellipsizeMode="tail" style={text(fitFontSize(row.nickname, nameRoom, ROW.font, 34), WHITE, '700', { flex: 1, marginRight: u(24) })}>{row.nickname}</Text>
                <Text allowFontScaling={false} numberOfLines={1} style={text(ROW.font, TONE[rateDirection(row.returnRate)], '800', { flexShrink: 0, fontVariant: ['tabular-nums'] })}>{row.rate}</Text>
              </View>
            );
          })}
        </View>
      )}
    </ShareCardFrame>
  );
}
