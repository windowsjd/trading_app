import React, { useCallback, useEffect, useRef, useState } from 'react';
import Svg, { Path } from 'react-native-svg';
import { BackHandler, StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { financial } from '../../theme/financialColors';
import { TEST_IDS } from '../../constants/testIds';
import type { TradingAccountPortfolioSummaryDto, TradingAccountPortfolioDto } from '../../features/tradingAccount/api';
import { homeTotalPnlKrw, homeUnrealizedPnlKrw } from '../../features/tradingAccount/homePortfolio';
import { formatFixedMoneyDecimal, formatFixedSignedPercent, formatKrw } from '../../utils/format';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import { GuestSignInActions } from '../../components/guest/GuestSignIn';
import ActionPressable from '../../components/common/ActionPressable';
import { DismissBackdrop } from '../../components/common/BottomSheetBackdrop';
import { SheetPortal, useOwnerScreenFocused } from '../../components/common/ScreenSheetHost';
import { fitHeroTotal, heroTotalWidth, HERO_ASIDE_GAP, HERO_TOTAL_FONT_SIZE, HERO_TOTAL_MIN_FONT_SIZE } from './heroTotalFit';

export const UNREALIZED_PNL_TOOLTIP_TEXT =
  '현재 보유 중인 종목과 선물 포지션에서 발생한 미실현 손익입니다. 총 손익에는 이미 확정된 손익과 수수료, 환율 변동 등도 반영됩니다.';

type Props = {
  summary: TradingAccountPortfolioSummaryDto | null;
  finalResult?: TradingAccountPortfolioDto['finalResult'];
  settled?: boolean;
  /** Account identifier used to clean up an open tooltip on account switch. */
  accountId?: string;
  /** Account opening capital (KRW) used for season/settled total PnL display. */
  initialCapitalKrw?: string | null;
  compactBottom?: boolean;
  compactTop?: boolean;
  unavailableMessage?: string;
  /** Season tier emblem, to the right of the numbers. */
  aside?: React.ReactNode;
};

type AnchorBox = { x: number; y: number; width: number; height: number };
type MeasurableNode = View & {
  measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
};

function signedTone(formatted: string | null, soft = false) {
  if (!formatted) return undefined;
  if (formatted.startsWith('+')) return soft ? styles.upSoft : styles.up;
  if (formatted.startsWith('-')) return soft ? styles.downSoft : styles.down;
  return undefined;
}

export default function HomeAssetHero({
  summary,
  finalResult,
  settled = false,
  accountId,
  initialCapitalKrw,
  compactBottom = false,
  compactTop = false,
  unavailableMessage,
  aside,
}: Props) {
  const { colors } = useAppearance();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const focused = useOwnerScreenFocused();
  // A settled season shows its stored final totals, ranked or not (a
  // participant who missed the final-ranking criteria keeps theirs too).
  const result = settled ? (finalResult && finalResult.state !== 'unavailable' ? finalResult : null) : summary;
  const total = result ? `${formatKrw(result.totalAssetKrw)}원` : '';
  const totalPnl = result ? homeTotalPnlKrw({ summary, finalResult, settled, initialCapitalKrw }) : null;
  const unrealizedPnl = !settled && summary ? homeUnrealizedPnlKrw(summary) : null;
  const showUnrealized = !settled && !!summary;

  const totalPnlText = totalPnl !== null ? formatFixedMoneyDecimal(totalPnl, 'KRW', true) : null;
  const returnRateText = result && result.returnRate !== null && result.returnRate !== undefined
    ? formatFixedSignedPercent(result.returnRate) : null;
  const validReturnRateText = returnRateText && returnRateText !== '-' ? returnRateText : null;
  const unrealizedPnlText = unrealizedPnl !== null ? formatFixedMoneyDecimal(unrealizedPnl, 'KRW', true) : null;
  const totalMetricTone = signedTone(totalPnlText ?? validReturnRateText, false);
  const unrealizedTone = signedTone(unrealizedPnlText, true);

  // Align the KRW value column of 총 손익 with 평가 손익 ? across font scales.
  const [measuredLabelWidth, setMeasuredLabelWidth] = useState(0);
  const estimatedLabelWidth = Math.round(78 * Math.min(Math.max(fontScale || 1, 1), 2));
  const labelMinWidth = showUnrealized ? (measuredLabelWidth > 0 ? measuredLabelWidth : estimatedLabelWidth) : undefined;

  // Speech-bubble tooltip for 평가 손익.
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [anchor, setAnchor] = useState<AnchorBox | null>(null);
  const [overlayOrigin, setOverlayOrigin] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const iconAnchorRef = useRef<MeasurableNode | null>(null);
  const overlayRef = useRef<MeasurableNode | null>(null);
  const closeTooltip = useCallback(() => setTooltipOpen(false), []);

  useEffect(() => {
    if (!focused) setTooltipOpen(false);
  }, [focused]);
  useEffect(() => {
    setTooltipOpen(false);
  }, [accountId, settled, showUnrealized]);
  useEffect(() => {
    if (!tooltipOpen || !BackHandler?.addEventListener) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setTooltipOpen(false);
      return true;
    });
    return () => subscription?.remove();
  }, [tooltipOpen]);

  const toggleTooltip = useCallback(() => {
    setTooltipOpen((open) => {
      if (open) return false;
      iconAnchorRef.current?.measureInWindow?.((x, y, width, height) => {
        if (Number.isFinite(x) && Number.isFinite(y) && width > 0 && height > 0) {
          setAnchor({ x, y, width, height });
        }
      });
      return true;
    });
  }, []);

  // The emblem keeps its place beside the total, so the total has one column
  // of fixed width whatever the amount; a total too long for it is drawn
  // smaller to fit (fitHeroTotal, from the measured widths), never cut. Only
  // large text on a narrow phone moves the emblem lower, beside the performance lines.
  const [row, setRow] = useState(0);
  // The measured one-line total, with the text it was measured for.
  const [natural, setNatural] = useState({ width: 0, height: 0, text: '' });
  // A new amount fits by its estimate until its own width is measured.
  const naturalWidth = result ? heroTotalWidth(natural, total) : 0;
  const [asideWidth, setAsideWidth] = useState(0);
  // Backstop: a drawn total that still breaks onto a second line takes half a
  // point off, until it fits or reaches the minimum. Kept while the measured
  // widths stay the same (an update with as many digits keeps its size).
  const fitInputs = `${row}|${aside ? asideWidth : '-'}|${naturalWidth}`;
  const [overflow, setOverflow] = useState({ inputs: '', steps: 0 });
  const shrinkSteps = overflow.inputs === fitInputs ? overflow.steps : 0;
  const fit = fitHeroTotal({
    row,
    aside: aside ? asideWidth : null,
    natural: naturalWidth,
    glyphs: Array.from(total).length,
    shrinkSteps,
  });
  const beside = !result || fit.beside;
  // One style object (not an array), sized only when the column needs it.
  const totalStyle = fit.fontSize === HERO_TOTAL_FONT_SIZE ? styles.total : { ...styles.total, fontSize: fit.fontSize };
  const asideView = aside ? (
    <View testID="home-hero-aside" style={styles.aside} onLayout={event => setAsideWidth(event.nativeEvent.layout.width)}>{aside}</View>
  ) : null;

  const bubbleWidth = Math.min(300, Math.max(200, (windowWidth || 390) - 32));
  const relAnchorX = anchor ? anchor.x - overlayOrigin.x : null;
  const relAnchorY = anchor ? anchor.y - overlayOrigin.y : null;
  const anchorCenterX = relAnchorX !== null && anchor ? relAnchorX + anchor.width / 2 : 96;
  const maxBubbleLeft = Math.max(16, (windowWidth || 390) - bubbleWidth - 16);
  const bubbleLeft = Math.min(maxBubbleLeft, Math.max(16, Math.round(anchorCenterX - 72)));
  const tailLeft = Math.min(bubbleWidth - 26, Math.max(12, Math.round(anchorCenterX - bubbleLeft - 6)));
  const bubbleTop = relAnchorY !== null && anchor
    ? Math.min(Math.max(16, relAnchorY + anchor.height + 8), Math.max(16, (windowHeight || 844) - 140))
    : 180;

  return (
    <View style={styles.host}>
      {result ? (
        // Measures the total at the base size on one line (a wide row inside a
        // zero-size clip, so a long amount is not capped by the screen and adds
        // no scrollable width); never shown or read.
        <View style={styles.measureClip} pointerEvents="none" accessible={false} accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants" aria-hidden>
          <View style={styles.measureRow}>
            <Text style={styles.total} onLayout={event => setNatural({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height, text: total })}
              accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>{total}</Text>
          </View>
        </View>
      ) : null}
      <View testID={TEST_IDS.home.summaryCard} style={[styles.heroRow, compactBottom && styles.compactBottom, compactTop && styles.compactTop]}
        onLayout={event => setRow(event.nativeEvent.layout.width)}>
        <View style={styles.hero}>
          <Text style={styles.label}>{settled ? '최종 자산' : '총 자산'}</Text>
          {result ? (
            <>
              {/* Keyed by its size: a remount reports its layout again, so each step is checked. */}
              <Text key={fit.fontSize} testID={TEST_IDS.home.totalAsset} style={totalStyle} onLayout={event => {
                // The measured one-line height is the same line box (the line height does not change with the size).
                const broke = natural.height > 0 && event.nativeEvent.layout.height > natural.height * 1.5;
                // Beside the emblem a step past the minimum moves the emblem below; otherwise stop at the minimum.
                if (broke && ((!!aside && fit.beside) || fit.fontSize > HERO_TOTAL_MIN_FONT_SIZE)) {
                  setOverflow(current => ({ inputs: fitInputs, steps: (current.inputs === fitInputs ? current.steps : 0) + 1 }));
                }
              }}>
                {total}
              </Text>
              <View style={styles.performanceRow}>
                <View style={styles.performance}>
                  <View testID="home-total-pnl" style={styles.metricRow}>
                    <View style={[styles.metricLabelCell, labelMinWidth ? { minWidth: labelMinWidth } : null]}>
                      <Text style={styles.totalPnlLabel}>총 손익</Text>
                    </View>
                    <Text testID="home-total-pnl-value" style={[styles.totalPnlValue, totalMetricTone]}>
                      {totalPnlText !== null && validReturnRateText !== null
                        ? `${totalPnlText} (${validReturnRateText})`
                        : totalPnlText !== null
                          ? `${totalPnlText} (알 수 없음)`
                          : validReturnRateText !== null
                            ? `알 수 없음 (${validReturnRateText})`
                            : '알 수 없음'}
                    </Text>
                  </View>
                  {/* Spot + futures Mark unrealized PnL aligned under 총 손익. */}
                  {showUnrealized ? (
                    <View testID="home-unrealized-pnl" style={styles.metricRow}>
                      <View
                        style={[styles.metricLabelCell, labelMinWidth ? { minWidth: labelMinWidth } : null]}
                        onLayout={(event) => {
                          const next = Math.ceil(event.nativeEvent.layout.width);
                          if (next > 0 && next !== measuredLabelWidth) setMeasuredLabelWidth(next);
                        }}
                      >
                        <Text style={styles.unrealizedLabel}>평가 손익</Text>
                        <View ref={iconAnchorRef} collapsable={false} style={styles.infoAnchor}>
                          <ActionPressable
                            testID="home-unrealized-pnl-info"
                            accessibilityRole="button"
                            accessibilityLabel="평가 손익 안내"
                            accessibilityHint="평가 손익과 총 손익의 차이 설명을 엽니다"
                            accessibilityState={{ expanded: tooltipOpen }}
                            aria-expanded={tooltipOpen}
                            hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
                            onPress={toggleTooltip}
                            style={styles.infoButton}
                          >
                            <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" aria-hidden>
                              <Path
                                d="M12 2.5a9.5 9.5 0 1 0 0 19a9.5 9.5 0 1 0 0-19Z"
                                stroke={colors.muted}
                                strokeWidth={2}
                              />
                              <Path
                                d="M9.5 9.4a2.6 2.6 0 0 1 5 .8c0 1.6-2.5 2-2.5 3.5M12 17.2v.4"
                                stroke={colors.muted}
                                strokeWidth={2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </Svg>
                          </ActionPressable>
                        </View>
                      </View>
                      <Text testID="home-unrealized-pnl-value" style={[styles.unrealizedValue, unrealizedTone]}>
                        {unrealizedPnlText ?? '알 수 없음'}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {beside ? null : asideView}
              </View>
            </>
          ) : (
            <InlineEmptyState
              title="수익률을 계산할 수 없습니다."
              message={unavailableMessage ?? '계정 성과 데이터가 아직 준비되지 않았습니다.'}
            />
          )}
        </View>
        {beside ? asideView : null}
      </View>
      {tooltipOpen && showUnrealized ? (
        <SheetPortal>
          <View
            ref={overlayRef}
            onLayout={() => {
              overlayRef.current?.measureInWindow?.((x, y) => {
                if (Number.isFinite(x) && Number.isFinite(y)) {
                  setOverlayOrigin((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
                }
              });
            }}
            style={styles.tooltipOverlay}
            pointerEvents="box-none"
          >
            <DismissBackdrop
              testID="home-unrealized-pnl-tooltip-backdrop"
              accessibilityLabel="평가 손익 안내 닫기"
              onPress={closeTooltip}
            />
            <View
              testID="home-unrealized-pnl-tooltip"
              accessibilityLiveRegion="polite"
              style={[styles.tooltipWrap, { top: bubbleTop, left: bubbleLeft, width: bubbleWidth }]}
            >
              <View style={[styles.tooltipTail, { left: tailLeft }]} accessible={false} pointerEvents="none">
                <Svg width={12} height={7} viewBox="0 0 12 7" fill="none">
                  <Path d="M1 7L6 1.5L11 7" fill={colors.surface} stroke={colors.border} strokeWidth={1} />
                </Svg>
              </View>
              <View style={styles.tooltipBubble}>
                <Text testID="home-unrealized-pnl-tooltip-text" style={styles.tooltipText}>
                  {UNREALIZED_PNL_TOOLTIP_TEXT}
                </Text>
              </View>
            </View>
          </View>
        </SheetPortal>
      ) : null}
    </View>
  );
}

/**
 * Guest browsing's 총 자산 (2026-10-30): the hero's place, label and type,
 * but a way in instead of numbers. A visitor has no account, so there is no
 * total, return or PnL to show — never a 0원 or 0% stand-in, and not a
 * financial-data error either.
 */
export function HomeGuestHero() {
  return (
    <View testID="home-guest-hero" style={[styles.heroRow, styles.compactTop, styles.compactBottom]}>
      <View style={styles.hero}>
        <Text style={styles.label}>총 자산</Text>
        <Text accessibilityRole="header" style={styles.guestTitle}>로그인 후 나의 자산을 확인하세요</Text>
        <Text style={styles.guestMessage}>가상투자를 시작하고 총자산과 수익률을 관리해 보세요.</Text>
        <GuestSignInActions testID="home-guest-hero" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { minWidth: 0 },
  heroRow: { paddingVertical: 12, flexDirection: 'row', alignItems: 'center', columnGap: HERO_ASIDE_GAP, minWidth: 0 },
  // The total's column: everything the emblem leaves, independent of the amount.
  hero: { gap: 4, minWidth: 0, flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  aside: { flexShrink: 0, marginLeft: 'auto' },
  measureClip: { position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', opacity: 0 },
  measureRow: { position: 'absolute', left: 0, top: 0, width: 4096, flexDirection: 'row' },
  // Lower emblem position (large text on a narrow phone only): beside the performance lines, below the total.
  performanceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: HERO_ASIDE_GAP, rowGap: 8, minWidth: 0 },
  compactBottom: { paddingBottom: 0 },
  compactTop: { paddingTop: 0 },
  // Quiet: the amount under it is the screen's largest type.
  label: { fontSize: 14, fontWeight: '600', lineHeight: 21, color: semantic.secondary },
  // Sentences in the total's place: they wrap at any width and text size.
  guestTitle: { fontSize: 24, lineHeight: 32, fontWeight: '700', color: semantic.text },
  guestMessage: { fontSize: 15, lineHeight: 23, color: semantic.secondary },
  // A smaller fitted size keeps this line height, so the hero never jumps when the amount changes.
  total: { fontSize: HERO_TOTAL_FONT_SIZE, fontWeight: '800', letterSpacing: -0.8, lineHeight: 46, flexShrink: 1, fontVariant: ['tabular-nums'] },
  performance: { gap: 4, marginTop: 4, flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0 },
  metricRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2, minWidth: 0 },
  metricLabelCell: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0, maxWidth: '100%' },
  totalPnlLabel: { fontSize: 14, lineHeight: 22, fontWeight: '600', color: semantic.secondary },
  totalPnlValue: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text, flexGrow: 1, flexShrink: 1, minWidth: 0, fontVariant: ['tabular-nums'] },
  unrealizedLabel: { fontSize: 14, lineHeight: 21, fontWeight: '500', color: semantic.secondary },
  unrealizedValue: { fontSize: 14, lineHeight: 21, fontWeight: '500', color: semantic.secondary, flexGrow: 1, flexShrink: 1, minWidth: 0, fontVariant: ['tabular-nums'] },
  infoAnchor: { width: 14, height: 14, alignItems: 'center', justifyContent: 'center' },
  infoButton: { width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  up: { color: financial.rise, fontWeight: '700' },
  down: { color: financial.fall, fontWeight: '700' },
  upSoft: { color: financial.rise, fontWeight: '600' },
  downSoft: { color: financial.fall, fontWeight: '600' },
  tooltipOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 20 },
  tooltipWrap: { position: 'absolute', paddingTop: 6 },
  tooltipTail: { position: 'absolute', top: 0, zIndex: 1 },
  tooltipBubble: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: semantic.border,
    backgroundColor: semantic.surface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  tooltipText: { fontSize: 13, lineHeight: 19, color: semantic.text },
});
