import React, { useEffect, useState } from 'react';
import { Text, View } from '../../theme/native';
import ProfileAvatar from '../common/ProfileAvatar';
import { profileImageUri } from '../../features/me/profileImageUri';
import { fitFontSize, type TradeShareCardModel } from '../../features/share/tradeShareDisplay';
import ShareCardFrame, { CARD_INK, cardScale, SHARE_CARD_COLORS, type ShareCardProps } from './ShareCardFrame';

const { white: WHITE, label: LABEL, soft: SOFT, subtle: SUBTLE } = CARD_INK;
/** How long a slow profile photo may hold the capture before the default avatar draws instead. */
const AVATAR_WAIT_MS = 6000;

/** The 수익 공유 card, drawn for one completed trade on the shared frame; every text, figure and the profile photo are drawn at run time. */
export default function TradeShareCard({ card, nickname, profileImageUrl, width, onReadinessChange, cardRef, testID = 'trade-share-card' }: ShareCardProps & {
  card: TradeShareCardModel; nickname: string; profileImageUrl: string | null;
}) {
  const { u, text } = cardScale(width);
  const photo = profileImageUri(profileImageUrl);
  // `drawn` is the photo given to the avatar: null once a slow photo gave way to the default one.
  const [avatar, setAvatar] = useState({ source: photo, drawn: photo, settled: !photo });
  if (avatar.source !== photo) setAvatar({ source: photo, drawn: photo, settled: !photo });
  useEffect(() => {
    if (avatar.settled) return;
    const timer = setTimeout(
      () => setAvatar((state) => (state.source === avatar.source ? { ...state, drawn: null, settled: true } : state)),
      AVATAR_WAIT_MS,
    );
    return () => clearTimeout(timer);
  }, [avatar.settled, avatar.source]);
  const headlineSize = fitFontSize(card.headline.value, card.headline.unit ? 744 : 876, 116, 60);
  const titleSize = fitFontSize(card.title, 876, 58, 34);
  // A nickname too long for one line even at its smallest size takes two (then an ellipsis).
  const nicknameLines = fitFontSize(nickname, 360, 42, 1) < 28 ? 2 : 1;
  const nicknameSize = nicknameLines === 1 ? fitFontSize(nickname, 360, 42, 28) : fitFontSize(nickname, 700, 32, 26);
  const toneColor = SHARE_CARD_COLORS[card.headline.tone];
  const divider = { width: u(3), height: u(36), backgroundColor: 'rgba(201,209,230,0.55)', marginHorizontal: u(38) };

  return (
    <ShareCardFrame width={width} cardRef={cardRef} testID={testID} invite="가상트레이딩 리그에 참여해보세요!" settled={avatar.settled} onReadinessChange={onReadinessChange}>
      {/* Profile: the member's own photo (or the app's default avatar), nickname and the completion time. */}
      <View style={{ position: 'absolute', left: u(72), top: u(304), height: u(118), flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: u(118), height: u(118), borderRadius: u(59), borderWidth: u(3), borderColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }}>
          <ProfileAvatar
            key={avatar.drawn ?? 'fallback'}
            profileImageUrl={avatar.drawn}
            size={u(110)}
            testID={`${testID}-avatar`}
            frameStyle={{ backgroundColor: '#22314f', borderWidth: 0 }}
            onImageSettled={() => setAvatar((state) => (state.drawn ? { ...state, settled: true } : state))}
          />
        </View>
        <View style={{ marginLeft: u(26), width: u(360) }}>
          <Text testID={`${testID}-nickname`} allowFontScaling={false} numberOfLines={nicknameLines} ellipsizeMode="tail" style={text(nicknameSize, WHITE, '700')}>
            {nickname}
          </Text>
          <Text testID={`${testID}-time`} allowFontScaling={false} numberOfLines={1} style={text(30, SUBTLE, '400', { marginTop: u(8) })}>
            {card.completedAt}
          </Text>
        </View>
      </View>

      {/* The contract (or holding) and, for a futures lifetime, its side and leverage. */}
      <View style={{ position: 'absolute', left: u(102), top: u(630), width: u(876) }}>
        <Text testID={`${testID}-title`} allowFontScaling={false} numberOfLines={1} style={text(titleSize, WHITE, '700')}>
          {card.title}
        </Text>
        {card.position ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: u(12) }}>
            <Text testID={`${testID}-direction`} allowFontScaling={false}
              style={text(44, card.position.direction === 'long' ? SHARE_CARD_COLORS.profit : SHARE_CARD_COLORS.loss, '700')}>
              {card.position.label}
            </Text>
            <View style={divider} />
            <Text testID={`${testID}-leverage`} allowFontScaling={false} style={text(44, SOFT, '700')}>
              {card.position.leverage}
            </Text>
            {card.position.part ? (
              <>
                <View style={divider} />
                <Text testID={`${testID}-part`} allowFontScaling={false} style={text(44, SOFT, '700')}>{card.position.part}</Text>
              </>
            ) : null}
          </View>
        ) : card.subtitle ? (
          <Text testID={`${testID}-subtitle`} allowFontScaling={false} numberOfLines={1} style={text(40, SOFT, '700', { marginTop: u(12) })}>
            {card.subtitle}
          </Text>
        ) : null}
      </View>

      {/* The one figure the member chose: 수익금액 (with its currency) or 수익률. */}
      <View style={{ position: 'absolute', left: u(102), top: u(822), width: u(876), flexDirection: 'row', alignItems: 'baseline' }}>
        <Text testID={`${testID}-headline`} allowFontScaling={false} numberOfLines={1}
          style={text(headlineSize, toneColor, '800', { letterSpacing: u(-1), fontVariant: ['tabular-nums'] })}>
          {card.headline.value}
        </Text>
        {card.headline.unit ? (
          <Text testID={`${testID}-unit`} allowFontScaling={false} style={text(56, WHITE, '800', { marginLeft: u(24) })}>
            {card.headline.unit}
          </Text>
        ) : null}
      </View>

      {/* Entry and exit (or average buy and sell) prices; a price without evidence is not drawn. */}
      {card.prices.length ? (
        <View style={{ position: 'absolute', left: u(121), top: u(1030), width: u(880), flexDirection: 'row' }}>
          {card.prices.map((price, index) => (
            <React.Fragment key={price.label}>
              {index > 0 ? <View style={{ width: u(3), height: u(86), backgroundColor: 'rgba(185,194,219,0.42)', marginTop: u(4), marginHorizontal: u(56) }} /> : null}
              <View style={{ width: index === 0 ? u(360) : u(400) }}>
                <Text testID={`${testID}-price-${index}-label`} allowFontScaling={false} numberOfLines={1} style={text(32, LABEL, '500')}>
                  {price.label}
                </Text>
                <Text testID={`${testID}-price-${index}`} allowFontScaling={false} numberOfLines={1}
                  style={text(fitFontSize(price.value, index === 0 ? 356 : 396, 48, 28), WHITE, '700', { marginTop: u(10), fontVariant: ['tabular-nums'] })}>
                  {price.value}
                </Text>
              </View>
            </React.Fragment>
          ))}
        </View>
      ) : null}

    </ShareCardFrame>
  );
}
