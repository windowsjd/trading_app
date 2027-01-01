import React, { useEffect, useState } from 'react';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Image, Text, View } from '../../theme/native';
import whaleArt from '../../assets/share-card/whale.png';
import waveArt from '../../assets/share-card/wave.png';
import type { ShareTone } from '../../features/share/tradeShareDisplay';

/**
 * What every shared card has in common (design: 트레이딩 클래스 수익 카드,
 * re-laid out to Instagram Stories' 9:16): the night sea with its whale and
 * wave, and the brand with its invitation. A card is laid out on a fixed
 * 1080 × 1920 design grid scaled to `width`, so the preview and the saved or
 * shared image are this same view: the sheet shows it scaled down and the
 * capture takes it at its own size. Nothing here depends on the app theme or
 * the system font size — the image is the same on every device. Only the
 * whale and the wave are pictures. Key content stays clear of the top and
 * bottom ~250 units that Instagram's own controls cover.
 */
export const SHARE_CARD_DESIGN = { width: 1080, height: 1920 } as const;

/** One saturated green for profit (no blend), red for loss, neutral white. */
export const SHARE_CARD_COLORS: Record<ShareTone, string> = {
  profit: '#14FA2A',
  loss: '#FF3B4A',
  neutral: '#E8EDF7',
};
export const CARD_INK = { white: '#FFFFFF', label: '#B9C2DB', soft: '#C9D1E6', subtle: '#E3E8F2' } as const;

export type ShareCardReadiness = 'loading' | 'ready' | 'failed';

/** Design units and text of a card `width` dp wide. */
export function cardScale(width: number) {
  const k = width / SHARE_CARD_DESIGN.width;
  const u = (value: number) => value * k;
  const text = (size: number, color: string, weight: '400' | '500' | '700' | '800', extra?: object) => ({
    fontSize: u(size),
    lineHeight: u(size * 1.22),
    color,
    fontWeight: weight,
    includeFontPadding: false,
    ...extra,
  });
  return { u, text };
}

export type ShareCardProps = {
  /** Rendered width in dp; the height follows 9:16. */
  width: number;
  /** Whether every picture is drawn, so a capture is complete. */
  onReadinessChange?: (readiness: ShareCardReadiness) => void;
  cardRef?: React.Ref<View>;
  testID?: string;
};

export default function ShareCardFrame({ width, cardRef, testID, invite, settled = true, onReadinessChange, children }: ShareCardProps & {
  invite: string;
  /** The card's own pictures are drawn too. */
  settled?: boolean;
  children: React.ReactNode;
}) {
  const { u, text } = cardScale(width);
  const [art, setArt] = useState({ whale: false, wave: false, failed: false });
  const readiness: ShareCardReadiness = art.failed ? 'failed' : art.whale && art.wave && settled ? 'ready' : 'loading';
  useEffect(() => {
    onReadinessChange?.(readiness);
  }, [onReadinessChange, readiness]);
  return (
    <View
      ref={cardRef}
      collapsable={false}
      testID={testID}
      style={{ width, height: u(SHARE_CARD_DESIGN.height), backgroundColor: '#011733', overflow: 'hidden' }}
    >
      <Svg width={width} height={u(SHARE_CARD_DESIGN.height)} viewBox="0 0 1080 1920" style={{ position: 'absolute', left: 0, top: 0 }}>
        <Defs>
          <LinearGradient id="shareCardBase" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#011c42" />
            <Stop offset="0.36" stopColor="#011631" />
            <Stop offset="0.58" stopColor="#01152e" />
            <Stop offset="0.74" stopColor="#011a3a" />
            <Stop offset="1" stopColor="#011632" />
          </LinearGradient>
          <RadialGradient id="shareCardGlow" cx="380" cy="150" r="660" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#00285e" stopOpacity="0.9" />
            <Stop offset="1" stopColor="#00285e" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="shareCardWaveGlow" cx="900" cy="1250" r="420" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#003b8f" stopOpacity="0.32" />
            <Stop offset="1" stopColor="#003b8f" stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="shareCardEdge" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor="#000a1e" stopOpacity="0.38" />
            <Stop offset="0.3" stopColor="#000a1e" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="1080" height="1920" fill="url(#shareCardBase)" />
        <Rect x="0" y="0" width="1080" height="1920" fill="url(#shareCardGlow)" />
        <Rect x="0" y="0" width="1080" height="1920" fill="url(#shareCardWaveGlow)" />
        <Rect x="0" y="0" width="1080" height="1920" fill="url(#shareCardEdge)" />
      </Svg>
      <Image
        source={whaleArt}
        accessible={false}
        resizeMode="stretch"
        onLoad={() => setArt((state) => ({ ...state, whale: true }))}
        onError={() => setArt((state) => ({ ...state, failed: true }))}
        style={{ position: 'absolute', left: u(451), top: u(173), width: u(629), height: u(542) }}
      />
      <Image
        source={waveArt}
        accessible={false}
        resizeMode="stretch"
        onLoad={() => setArt((state) => ({ ...state, wave: true }))}
        onError={() => setArt((state) => ({ ...state, failed: true }))}
        style={{ position: 'absolute', left: u(-10), top: u(1190), width: u(1100), height: u(305) }}
      />

      {children}

      {/* Brand: name and invitation, exactly as approved. */}
      <View style={{ position: 'absolute', left: 0, right: 0, top: u(1494), alignItems: 'center' }}>
        <Text testID={`${testID}-brand`} allowFontScaling={false} style={text(62, CARD_INK.white, '800', { letterSpacing: u(1) })}>
          트레이딩 클래스
        </Text>
        <Text testID={`${testID}-invite`} allowFontScaling={false} style={text(38, CARD_INK.subtle, '500', { marginTop: u(18) })}>
          {invite}
        </Text>
      </View>
    </View>
  );
}
