import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PixelRatio, Text, useWindowDimensions, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../common/ActionPressable';
import { SHARE_CAPTURE_SUPPORTED, captureShareCard, openShareSheet, saveToPhotos, type CapturedShareImage } from '../../features/share/shareImage';
import { shareOutcomeMessage, type ShareAction, type ShareOutcome } from '../../features/share/shareTargets';
import { getSessionGeneration, isCurrentSession } from '../../services/api/sessionOwnership';
import { SHARE_CARD_DESIGN, type ShareCardProps, type ShareCardReadiness } from './ShareCardFrame';
import ShareActionIcon from './ShareActionIcon';

type SharedCard = {
  cardRef: React.RefObject<View>;
  readiness: ShareCardReadiness;
  setReadiness: (readiness: ShareCardReadiness) => void;
  /** The action in flight; nothing else starts before it ends. */
  running: ShareAction | null;
  status: { text: string; error: boolean } | null;
  clearStatus: () => void;
  /** The picture is complete and can leave the app. */
  ready: boolean;
  run: (action: ShareAction) => Promise<void>;
};

/**
 * What 수익 공유 and 결과 공유 do with their card. 공유하기 (the system share
 * sheet, where the user picks KakaoTalk, Instagram, Telegram or any other app)
 * and 이미지 저장 work on the picture alone, made on this device and never sent
 * to the server. One runs at a time, each on a capture of exactly the card on
 * screen; closing the sheet, leaving the screen or a session change drops an
 * action in flight before anything is shared.
 */
export function useShareCard({ contentKey, complete, onBusyChange, share = openShareSheet }: {
  /** Exactly what is on screen: anything changed is a new image. */
  contentKey: string;
  /** Everything the card says is known. */
  complete: boolean;
  onBusyChange: (busy: boolean) => void;
  share?: (image: CapturedShareImage) => Promise<ShareOutcome>;
}): SharedCard {
  const [readiness, setReadiness] = useState<ShareCardReadiness>('loading');
  const [running, setRunning] = useState<ShareAction | null>(null);
  const [status, setStatus] = useState<SharedCard['status']>(null);
  const cardRef = useRef<View>(null);
  const lock = useRef(false);
  const alive = useRef(true);
  const capture = useRef<{ key: string; image: CapturedShareImage } | null>(null);
  const open = useRef(share);
  useEffect(() => { open.current = share; });
  useEffect(() => () => {
    alive.current = false;
  }, []);
  useEffect(() => {
    onBusyChange(running !== null);
    return () => onBusyChange(false);
  }, [onBusyChange, running]);

  const run = useCallback(async (action: ShareAction) => {
    if (lock.current || !complete) return;
    lock.current = true;
    setRunning(action);
    setStatus(null);
    const owner = getSessionGeneration();
    const current = () => alive.current && isCurrentSession(owner);
    const say = (outcome: ShareOutcome) => {
      const text = current() ? shareOutcomeMessage(outcome, action) : null;
      setStatus(text ? { text, error: outcome !== 'saved' } : null);
    };
    try {
      if (!SHARE_CAPTURE_SUPPORTED) return say('unsupported');
      let image = capture.current?.key === contentKey ? capture.current.image : null;
      if (!image) {
        try {
          image = await captureShareCard(cardRef);
        } catch {
          return say('capture_failed');
        }
        capture.current = { key: contentKey, image };
      }
      if (!current()) return;
      const outcome = action === 'save' ? await saveToPhotos(image) : await open.current(image);
      // A finished or dismissed share sheet needs no message: closing it is not a failure.
      say(outcome);
    } catch {
      // The device layer answers outcomes; anything it throws is still a failure, never silence.
      say('failed');
    } finally {
      lock.current = false;
      if (alive.current) setRunning(null);
    }
  }, [complete, contentKey]);

  const clearStatus = useCallback(() => setStatus(null), []);
  return { cardRef, readiness, setReadiness, running, status, clearStatus, run, ready: SHARE_CAPTURE_SUPPORTED && complete && readiness === 'ready' };
}

/** The card as it will be shared: its natural size is 1080 × 1920 device pixels, shown here scaled. */
export function ShareCardPreview({ card, label, testID, children }: {
  card: SharedCard;
  /** The whole card in words. */
  label: string;
  testID: string;
  children: (props: Pick<ShareCardProps, 'width' | 'cardRef' | 'onReadinessChange'>) => React.ReactNode;
}) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const width = SHARE_CARD_DESIGN.width / PixelRatio.get();
  const height = SHARE_CARD_DESIGN.height / PixelRatio.get();
  const previewHeight = Math.max(220, Math.min(420, windowHeight * 0.413, ((windowWidth - 64) * 16) / 9));
  const previewWidth = (previewHeight * 9) / 16;
  const scale = previewWidth / width;
  return (
    <View style={[styles.preview, { width: previewWidth, height: previewHeight }]} accessible accessibilityRole="image" accessibilityLabel={label} testID={testID}>
      {/* Scaled from its top-left corner: the view the capture takes is this one, at its own size. */}
      <View style={{ width, height, transform: [
        { translateX: (-width * (1 - scale)) / 2 },
        { translateY: (-height * (1 - scale)) / 2 },
        { scale },
      ] }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {children({ width, cardRef: card.cardRef, onReadinessChange: card.setReadiness })}
      </View>
    </View>
  );
}

const ACTIONS = {
  share: { label: '공유하기', busyLabel: '여는 중…', accessibilityLabel: '공유하기, 공유할 앱 선택' },
  save: { label: '이미지 저장', busyLabel: '저장하는 중…', accessibilityLabel: '이미지 저장' },
} as const;

export function ShareCardAction({ card, action, testID }: { card: SharedCard; action: ShareAction; testID: string }) {
  const { running, ready } = card;
  const { label, busyLabel, accessibilityLabel } = ACTIONS[action];
  const disabled = !ready || !!running;
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, busy: running === action }} aria-disabled={disabled} aria-busy={running === action} disabled={disabled} onPress={() => void card.run(action)}
      style={[styles.action, (!ready || (running && running !== action)) && styles.dimmed]}>
      <ShareActionIcon action={action} />
      <Text style={styles.actionText}>{running === action ? busyLabel : label}</Text>
    </ActionPressable>
  );
}

/** What the last action came to, or why none can start yet. */
export function ShareCardStatus({ card, testID }: { card: SharedCard; testID: string }) {
  const { status, readiness } = card;
  if (status) return <Text testID={`${testID}-status`} accessibilityLiveRegion="polite" style={status.error ? styles.error : styles.helper}>{status.text}</Text>;
  if (!SHARE_CAPTURE_SUPPORTED) return <Text testID={`${testID}-unsupported`} style={styles.helper}>{shareOutcomeMessage('unsupported', 'share')}</Text>;
  if (readiness === 'failed') return <Text testID={`${testID}-art-failed`} style={styles.error}>카드 이미지를 불러오지 못했어요. 시트를 닫았다가 다시 열어 주세요.</Text>;
  if (readiness === 'loading') return <Text testID={`${testID}-preparing`} style={styles.helper}>카드를 준비하고 있어요.</Text>;
  return null;
}

// Plain objects: harnesses load sheets with minimal native mocks. Labels wrap
// at large font sizes instead of clipping; the card itself never scales text.
const styles = {
  preview: { alignSelf: 'center', overflow: 'hidden', borderRadius: 18, backgroundColor: '#011733' },
  dimmed: { opacity: 0.45 },
  action: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, borderRadius: 12,
    borderWidth: 1, borderColor: semantic.border, backgroundColor: semantic.raised, paddingHorizontal: 16, paddingVertical: 6 },
  actionText: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text, textAlign: 'center' },
  helper: { fontSize: 13, lineHeight: 20, color: semantic.secondary },
  error: { fontSize: 13, lineHeight: 20, color: semantic.error },
} as const;
