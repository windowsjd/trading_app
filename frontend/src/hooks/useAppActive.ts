import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * Whether the app is in front (false behind another app or a locked screen).
 * iOS's short `inactive` moments (a pulled-down notification list) still count.
 */
export function useAppActive(): boolean {
  const [active, setActive] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state !== 'background'));
    return () => subscription.remove();
  }, []);
  return active;
}
