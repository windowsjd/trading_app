import React, { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';

/**
 * The order screen draws two parts that belong to the keyed order form (its
 * inputs, quote, wallet reads and submit lock): the sticky footer's figures and
 * main button, and the order book's price fill. Each owner keeps its state and
 * hands its part to the screen here, so the part always comes from the same
 * render as the inputs it describes.
 *
 * Like SheetPortal, but the slot is a leaf: filling it re-renders only the
 * slot, never the owners. Without a provider (tests, other screens) the part
 * renders in place and nothing can be filled from a book.
 */
export type OrderAsideSlotName = 'footer';

/**
 * Where a price tapped in the order book goes: the field the form shows for it
 * now (지정가, 감시가격 or 발동 시 지정가격). Input help only — it types the
 * price; the form validates and sends as for a typed one. A 시장가 form
 * registers none, so the book's rows are not offered as buttons then.
 */
export type OrderPriceTarget = { label: string; fill: (price: string) => void };

type Store = {
  get: (name: OrderAsideSlotName) => React.ReactNode | undefined;
  set: (name: OrderAsideSlotName, node: React.ReactNode | undefined) => void;
  getTarget: () => OrderPriceTarget | null;
  /** `owner` claims the target with one, and releases only its own with null. */
  claimTarget: (owner: object, target: OrderPriceTarget | null) => void;
  subscribe: (listener: () => void) => () => void;
};

function createStore(): Store {
  const slots = new Map<OrderAsideSlotName, React.ReactNode>();
  // The latest fill is read at the tap; listeners hear only a new owner or
  // label, so the book does not re-render with every keystroke of the form.
  let claim: { owner: object; label: string; fill: (price: string) => void } | null = null;
  let shown: OrderPriceTarget | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    get: (name) => slots.get(name),
    set: (name, node) => {
      if (slots.get(name) === node) return;
      if (node === undefined) slots.delete(name);
      else slots.set(name, node);
      notify();
    },
    getTarget: () => shown,
    claimTarget: (owner, target) => {
      if (!target) {
        if (claim?.owner !== owner) return;
        claim = null;
        shown = null;
        notify();
        return;
      }
      const changed = claim?.owner !== owner || claim.label !== target.label;
      claim = { owner, label: target.label, fill: target.fill };
      if (!changed) return;
      shown = { label: target.label, fill: (price) => { if (claim?.owner === owner) claim.fill(price); } };
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const OrderAsideContext = createContext<Store | null>(null);
const noSubscription = () => () => {};

export function OrderAsideProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(createStore);
  return <OrderAsideContext.Provider value={store}>{children}</OrderAsideContext.Provider>;
}

/** Where a slot's part is drawn. */
export function OrderAsideSlot({ name }: { name: OrderAsideSlotName }) {
  const store = useContext(OrderAsideContext);
  const node = useSyncExternalStore(store?.subscribe ?? noSubscription, () => store?.get(name));
  return <>{node ?? null}</>;
}

/** Whether `name` has a part to draw (e.g. the footer is shown only when a form fills it). */
export function useOrderAsideFilled(name: OrderAsideSlotName) {
  const store = useContext(OrderAsideContext);
  return useSyncExternalStore(store?.subscribe ?? noSubscription, () => store?.get(name) !== undefined);
}

/**
 * The end of a form's scroll content: while no footer is drawn (the form loads,
 * failed, or there is no account) the content keeps the bottom inset clear
 * itself; with a footer, the footer pads the inset.
 */
export function FooterInsetSpacer() {
  const filled = useOrderAsideFilled('footer');
  const insets = useSafeAreaInsets();
  return filled || !insets.bottom ? null : <View testID="order-footer-inset-spacer" style={{ height: insets.bottom }} />;
}

/** Draws `children` in the slot (before paint), or in place without a provider. */
export function OrderAsidePortal({ name, children }: { name: OrderAsideSlotName; children: React.ReactNode }) {
  const store = useContext(OrderAsideContext);
  useLayoutEffect(() => {
    store?.set(name, children);
  });
  // The owner unmounting (another side, asset, account or method) empties the
  // slot: no part outlives the state it was drawn from.
  useLayoutEffect(() => () => store?.set(name, undefined), [store, name]);
  return store ? null : <>{children}</>;
}

/**
 * The form's current price field for the order book (null: none, e.g.
 * 시장가). The latest target is kept each render; null or unmounting releases
 * only this owner's own claim, so a parent form's null never clears the
 * conditional form drawn inside it, and a tap never writes into a form that is
 * gone.
 */
export function useOrderPriceTarget(target: OrderPriceTarget | null) {
  const store = useContext(OrderAsideContext);
  const [owner] = useState(() => ({}));
  useLayoutEffect(() => {
    store?.claimTarget(owner, target);
  });
  useLayoutEffect(() => () => store?.claimTarget(owner, null), [store, owner]);
}

/** The current price target, re-read whenever a form registers another one. */
export function useOrderPriceFill(): OrderPriceTarget | null {
  const store = useContext(OrderAsideContext);
  return useSyncExternalStore(store?.subscribe ?? noSubscription, () => store?.getTarget() ?? null);
}

/** Whether this screen draws the footer slot (a provider is mounted). */
export function useOrderAsideAvailable() {
  return useContext(OrderAsideContext) !== null;
}
