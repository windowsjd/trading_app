import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal, useOwnerScreenFocused } from '../../components/common/ScreenSheetHost';
import { BUY_COLOR, SELL_COLOR } from '../../features/order/sideColors';
import { getAssetNameDisplay } from '../../utils/format';

/**
 * 주문 확인: the step between an order button and the form's own submit
 * (2026-12-24). It only shows what the form is about to send and asks once
 * more; the form keeps its gates, quote, request lock and idempotency key, and
 * builds the request when — and only when — the confirm button is pressed.
 *
 * `asked` is the order (its core inputs, as the form's signature) the user
 * asked to confirm. The sheet is open only while the form still holds that very
 * order: another account, asset, side, method, amount, price or leverage closes
 * it (as does leaving the screen), and the new order is asked again.
 */
export function useOrderConfirm() {
  const [asked, setAsked] = useState<string | null>(null);
  const ask = useCallback((signature: string) => { Keyboard.dismiss(); setAsked(signature); }, []);
  const close = useCallback(() => setAsked(null), []);
  return { asked, ask, close };
}

/** `삼성전자 · 005930`, `비트코인 · BTCUSDT`: the name and its code, once when they are the same. */
export function confirmAssetLabel(asset: { name?: string | null; symbol?: string | null; market?: string | null }) {
  const { primary } = getAssetNameDisplay(asset);
  return asset.symbol && asset.symbol !== primary ? `${primary} · ${asset.symbol}` : primary;
}

export type OrderConfirmRow = { label: string; value: string; testID?: string; strong?: boolean };

type Props = {
  confirm: ReturnType<typeof useOrderConfirm>;
  /** The form's core inputs now, as given to `confirm.ask`. */
  signature: string;
  /** Buy/long or sell/short: the existing side color. */
  side: 'buy' | 'sell';
  title: string;
  /** Read from the same render whose values are sent, so they always match; empty ones are left out. */
  rows: readonly (OrderConfirmRow | null | false)[];
  notes?: readonly (string | null | false | undefined)[];
  confirmLabel: string;
  /** Why the form would refuse it now (price, balance, trading state); the confirm button waits. */
  blockedReason: string | null;
  /** The form's existing submit, checks included. */
  onConfirm: () => void;
};

export default function OrderConfirmSheet({ confirm, signature, onConfirm, ...body }: Props) {
  const { asked, close } = confirm;
  const focused = useOwnerScreenFocused();
  const open = focused && asked !== null && asked === signature;
  const stale = asked !== null && !open;
  useEffect(() => { if (stale) close(); }, [close, stale]);
  // What a press does is always the form as it is now: a tap that lands after the
  // order changed, or a second tap before the sheet has closed, sends nothing.
  const live = useRef({ open, blockedReason: body.blockedReason, onConfirm });
  live.current = { open, blockedReason: body.blockedReason, onConfirm };
  // A form replaced while asking (a failed read, a switched account) asks again.
  useEffect(() => () => { live.current.open = false; close(); }, [close]);
  // The submitted (or changed) form's values never flash in the closing sheet.
  const last = useRef(body);
  if (open) last.current = body;
  const shown = last.current;
  const submit = () => {
    const now = live.current;
    if (!now.open || now.blockedReason) return;
    now.open = false;
    close();
    now.onConfirm();
  };
  return (
    <SheetPortal>
      <InlineBottomSheet testID="order-confirm" visible={open} onClose={close}>
        <Text accessibilityRole="header" testID="order-confirm-title" style={styles.title}>{shown.title}</Text>
        <ScrollView testID="order-confirm-scroll" style={styles.scroll} contentContainerStyle={styles.content}>
          {shown.rows.map((row) => row ? (
            <View key={row.label} testID={row.testID} style={styles.row}>
              <Text style={styles.label}>{row.label}</Text>
              <Text style={row.strong ? styles.strong : styles.value}>{row.value}</Text>
            </View>
          ) : null)}
          {shown.notes?.map((note) => note ? <Text key={note} style={styles.note}>{note}</Text> : null)}
          {shown.blockedReason ? (
            <Text testID="order-confirm-blocked" accessibilityLiveRegion="polite" style={styles.blocked}>{shown.blockedReason}</Text>
          ) : null}
        </ScrollView>
        <View style={styles.actions}>
          <CTAButton testID="order-confirm-cancel" variant="neutral" label="취소" onPress={close} style={styles.cancel} />
          <CTAButton testID="order-confirm-submit" ripple="subtle" label={shown.confirmLabel}
            state={shown.blockedReason ? 'disabled' : 'enabled'} onPress={submit}
            style={shown.side === 'buy' ? styles.buy : styles.sell} />
        </View>
      </InlineBottomSheet>
    </SheetPortal>
  );
}

// Plain objects: loaded by harnesses with minimal native mocks. Both buttons
// share the neutral button's corners; long values wrap inside the sheet.
const submitStyle = { flex: 2, borderRadius: 12 } as const;
const styles = {
  title: { fontSize: 18, lineHeight: 26, fontWeight: '700', paddingHorizontal: 4, paddingTop: 4 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: 10, paddingHorizontal: 4, paddingVertical: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', columnGap: 12, rowGap: 2, minWidth: 0 },
  label: { flexShrink: 1, fontSize: 14, lineHeight: 21, color: semantic.secondary },
  value: { flexShrink: 1, minWidth: 0, marginLeft: 'auto', fontSize: 14, lineHeight: 21, fontWeight: '600', color: semantic.text, textAlign: 'right', fontVariant: ['tabular-nums'] as 'tabular-nums'[] },
  strong: { flexShrink: 1, minWidth: 0, marginLeft: 'auto', fontSize: 16, lineHeight: 23, fontWeight: '700', color: semantic.text, textAlign: 'right', fontVariant: ['tabular-nums'] as 'tabular-nums'[] },
  note: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  blocked: { fontSize: 13, lineHeight: 19, color: semantic.error },
  actions: { flexDirection: 'row', alignItems: 'stretch', gap: 10, paddingTop: 4 },
  cancel: { flex: 1 },
  buy: { ...submitStyle, backgroundColor: BUY_COLOR },
  sell: { ...submitStyle, backgroundColor: SELL_COLOR },
} as const;
