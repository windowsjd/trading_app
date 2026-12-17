import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ParamListBase, RouteProp } from '@react-navigation/native';
import { springConfig } from '../../components/common/criticalSpring';
import { Animated, Platform } from '../../theme/native';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { tabEnterMotion } from './transitionPolicy';

/** The tab the last switch brought in; `n` counts switches (0: the navigator's first tab). */
type Arrival = { key: string; n: number };
const TabArrivalContext = createContext<Arrival>({ key: '', n: 0 });

/**
 * The tab navigator's `layout`: a switch is read from the navigator's own
 * state, in the very render that shows the new tab. A tab regaining focus
 * because a screen above the tabs closed, or the selected tab pressed again
 * (back to its first screen), is not a switch.
 */
export function tabNavigatorLayout({ state, children }: {
  state: { index: number; routes: readonly { key: string }[] };
  children: React.ReactNode;
}): React.ReactElement {
  return <TabArrivals focused={state.routes[state.index]?.key ?? ''}>{children}</TabArrivals>;
}

function TabArrivals({ focused, children }: { focused: string; children: React.ReactNode }) {
  const [arrival, setArrival] = useState<Arrival>({ key: focused, n: 0 });
  // Derived during render (React re-renders this component before its
  // children), so the arriving tab is drawn at its start pose in its first frame.
  if (arrival.key !== focused) setArrival({ key: focused, n: arrival.n + 1 });
  return <TabArrivalContext.Provider value={arrival}>{children}</TabArrivalContext.Provider>;
}

/** The tab navigator's `screenLayout`: each tab's content settles as it arrives. */
export function tabScreenLayout({ children, route }: { children: React.ReactElement; route: RouteProp<ParamListBase> }): React.ReactElement {
  return <TabEnter routeKey={route.key}>{children}</TabEnter>;
}

function TabEnter({ routeKey, children }: { routeKey: string; children: React.ReactElement }) {
  const reduced = useReducedMotion();
  const arrival = useContext(TabArrivalContext);
  const arriving = arrival.key === routeKey && arrival.n > 0 ? arrival.n : 0;
  // The switch that last brought this tab in (a lazily mounted tab arrives on mount).
  const [turn, setTurn] = useState(arriving);
  if (arriving && arriving !== turn) setTurn(arriving);
  // One value per arrival, created at the start pose: the commit that shows
  // the tab already draws it there, never a frame of the settled tab first.
  const enter = useMemo(() => new Animated.Value(turn ? 0 : 1), [turn]);
  useEffect(() => {
    if (!turn) return;
    if (reduced) {
      enter.setValue(1);
      return;
    }
    const { omega } = tabEnterMotion;
    Animated.spring(enter, {
      toValue: 1,
      ...springConfig(omega, omega, 0.001),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    }).start();
    // A later arrival makes a new value; this one may finish on a hidden tab.
  }, [enter, reduced, turn]);
  const settle = useMemo(() => ({
    opacity: enter.interpolate({ inputRange: [0, 1], outputRange: [tabEnterMotion.opacity, 1], extrapolate: 'clamp' }),
    transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [tabEnterMotion.rise, 0], extrapolate: 'clamp' }) }],
  }), [enter]);
  return <Animated.View style={[styles.fill, !reduced && settle]}>{children}</Animated.View>;
}

// A plain object: this wrapper sits around every tab.
const styles = { fill: { flex: 1 } } as const;
