import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { useKeyboardCover } from '../../hooks/useKeyboardCover';
import ActionPressable from './ActionPressable';
import { springConfig, SpringTrack } from './criticalSpring';
import { useSheetOwnerFocused } from './ScreenSheetHost';

/**
 * Bottom sheets move on critically damped springs (criticalSpring): the rise
 * starts on its first frame and settles smoothly (ω 13: 90% at 177ms, 95% at
 * 230ms); the close leaves faster (ω 18: 90% at 128ms, 95% at 166ms). Each
 * travels the sheet's own measured height, so a short sheet is visible from
 * the first frame of its rise and stays visible to the end of its fall, with
 * the dim (the same progress) fading alongside.
 */
export const sheetMotion = { open: 13, close: 18 } as const;
// Progress precision (≈ 0.8px over a full-height sheet) and the speed under which it is at rest.
const REST = 0.001;
const REST_SPEED = 0.02;

/**
 * Presence for a bottom sheet: `progress` 0→1 drives the dim (opacity) and the
 * sheet (translateY) together; the content stays mounted through the closing
 * motion only. The rise starts once the opened sheet reports its height
 * (`ready`); a reopen during closing continues from the current point and
 * speed, and a sheet closed before it was measured never moves.
 */
export function useSheetMotion(visible: boolean) {
  const reduced = useReducedMotion();
  const native = Platform.OS !== 'web';
  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(0)).current;
  const [springs] = useState(() => new SpringTrack(0));
  // The opened frame measured its travel (reset when a close unmounts it).
  const measured = useRef(false);
  const running = useRef<Animated.CompositeAnimation | null>(null);
  const wanted = useRef(visible);
  wanted.current = visible;
  const move = useCallback((to: 0 | 1) => {
    const unmount = () => { if (!wanted.current) { measured.current = false; setMounted(false); } };
    if (reduced || (to === 0 && !measured.current)) {
      running.current?.stop();
      running.current = null;
      springs.jump(to);
      progress.setValue(to);
      if (to === 0) unmount();
      return;
    }
    if (springs.target === to) return;
    const omega = to ? sheetMotion.open : sheetMotion.close;
    const velocity = springs.launch(to, omega, performance.now());
    const animation = Animated.spring(progress, {
      toValue: to,
      ...springConfig(omega, velocity, REST, REST_SPEED),
      useNativeDriver: native,
      isInteraction: false,
    });
    running.current = animation;
    animation.start(({ finished }) => {
      if (!finished || running.current !== animation) return;
      running.current = null;
      springs.jump(to);
      if (to === 0) unmount();
    });
  }, [native, progress, reduced, springs]);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      // Reduced Motion shows the sheet in place; otherwise it rises once measured.
      if (reduced || measured.current) move(1);
    } else {
      move(0);
    }
  }, [move, reduced, visible]);
  useEffect(() => () => running.current?.stop(), []);
  const ready = useCallback(() => {
    if (measured.current) return;
    measured.current = true;
    if (wanted.current) move(1);
  }, [move]);
  return { mounted: visible || mounted, progress, ready };
}

/**
 * A bottom sheet drawn in the app's own view tree (see ScreenSheetHost), so a
 * beginner quest spotlight can still point into it; native modals would cover
 * the guide. The dim fades while the sheet rises from and returns to the
 * bottom. `dismissible=false` (a command in flight) keeps every close path —
 * backdrop, close button, Android back — from looking like a cancel.
 */
export default function InlineBottomSheet(props: SheetProps) {
  const ownerFocused = useSheetOwnerFocused();
  const { mounted, progress, ready } = useSheetMotion(props.visible);
  // Closed sheets mount nothing (no insets, keyboard or back listeners). An
  // open sheet whose screen another tab or pushed screen covers stays mounted
  // (its form and a command in flight keep their state) but draws nothing,
  // takes no touch and leaves Back to the screen on top; it shows on return.
  return mounted ? <SheetFrame {...props} hidden={!ownerFocused} progress={progress} onMeasured={ready} /> : null;
}

type SheetProps = {
  visible: boolean;
  onClose: () => void;
  dismissible?: boolean;
  title?: string;
  testID?: string;
  /** An inset card with every corner rounded, lifted off the screen edges. */
  floating?: boolean;
  /** How far below the window's top this sheet's layer starts: a native header's height. */
  topInset?: number;
  /** The color over the screen behind, where a design sets its own (새 시즌 참여). */
  dim?: string;
  children: React.ReactNode;
};

function SheetFrame({ visible, hidden, onClose, dismissible = true, title, testID, floating = false, topInset = 0, dim, children, progress, onMeasured }: SheetProps & {
  hidden: boolean; progress: Animated.Value; onMeasured: () => void;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const shown = visible && !hidden;

  useEffect(() => {
    if (!shown) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dismissible) onClose();
      return true;
    });
    return () => subscription.remove();
  }, [dismissible, onClose, shown]);

  // The sheet rises above the keyboard on both platforms. Android draws edge
  // to edge, so the keyboard covers the window instead of resizing it. The
  // sheet layer spans the app window, so its bottom is the window's. A
  // closing sheet keeps its place: it falls from where it stood, not first
  // dropping by the keyboard's height as the keyboard goes.
  const live = useKeyboardCover(shown, insets.bottom);
  const standing = useRef(live);
  if (visible) standing.current = live;
  const keyboard = visible ? live : standing.current;
  const below = floating ? (keyboard ? 0 : insets.bottom) + FLOAT_GAP : 0;

  // The distance to just below the screen edge: the sheet's height and the
  // space under it. Until measured it waits a full window down (out of view).
  // A closing sheet's travel only grows, so its last frame is out of view.
  const [travel, setTravel] = useState<number | null>(null);
  const measure = (event: LayoutChangeEvent) => {
    const { height: own } = event.nativeEvent.layout;
    if (!(own > 0)) return;
    const next = own + below + keyboard;
    setTravel((last) => (last === null || (visible ? Math.abs(next - last) > 0.5 : next > last) ? next : last));
  };
  const measured = travel !== null;
  useEffect(() => { if (measured) onMeasured(); }, [measured, onMeasured]);
  const start = travel ?? height + below + keyboard;
  const translateY = useMemo(() => progress.interpolate({ inputRange: [0, 1], outputRange: [start, 0] }), [progress, start]);

  // A screen under a native header hosts its sheets below that header: a tall
  // sheet stops at its layer's top, never behind the header.
  const [layer, setLayer] = useState<number | null>(null);

  const close = () => { if (dismissible) { Keyboard.dismiss(); onClose(); } };
  return (
    <View testID={testID} style={[StyleSheet.absoluteFill, hidden && styles.hidden]} pointerEvents={shown ? 'auto' : 'none'}
      onLayout={(event) => { const { height: own } = event.nativeEvent.layout; if (own > 0) setLayer(own); }}>
      <Animated.View pointerEvents="none" style={[styles.dim, dim !== undefined && { backgroundColor: dim }, { opacity: progress }]} />
      <Pressable testID={testID ? `${testID}-backdrop` : undefined} accessible={false} importantForAccessibility="no"
        style={StyleSheet.absoluteFill} onPress={close} />
      <Animated.View accessibilityViewIsModal onLayout={measure} style={[styles.anchor, floating && {
        left: FLOAT_GAP, right: FLOAT_GAP, bottom: below,
      }, {
        maxHeight: Math.min(height * 0.92, (layer ?? height) - topInset) - keyboard - (floating ? insets.top + FLOAT_GAP : 0),
        marginBottom: keyboard,
        transform: [{ translateY }],
      }]}>
        {/* Themed colors resolve on View, not on the Animated wrapper. */}
        <View style={[styles.sheet, floating ? styles.floatingSheet : { paddingBottom: (keyboard ? 12 : Math.max(insets.bottom, 12)) + 8 }]}>
        <View style={styles.grabber} accessible={false} />
        {title ? (
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <ActionPressable testID={testID ? `${testID}-close` : undefined} accessibilityRole="button" accessibilityLabel="닫기"
              accessibilityState={{ disabled: !dismissible }} disabled={!dismissible} onPress={close} style={styles.close}>
              <Text style={[styles.closeText, !dismissible && styles.closeDisabled]}>닫기</Text>
            </ActionPressable>
          </View>
        ) : null}
        {children}
        </View>
      </Animated.View>
    </View>
  );
}

const FLOAT_GAP = 10;

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  dim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.32)' },
  anchor: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  sheet: {
    flexShrink: 1,
    backgroundColor: semantic.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 8,
    paddingHorizontal: 16,
    gap: 8,
  },
  floatingSheet: { borderRadius: 24, paddingBottom: 12 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: semantic.border, marginBottom: 4 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 4 },
  title: { flex: 1, minWidth: 0, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  close: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  closeText: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: semantic.secondary },
  closeDisabled: { opacity: 0.4 },
});
