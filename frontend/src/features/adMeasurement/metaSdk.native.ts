import { AppState, NativeModules, Platform } from 'react-native';
import type { Tracking } from './consent';
import type { MetaMeasurementSdk, StartResult } from './controller';

/** The patched FBSettings bridge exposes only start, stop and the fixed registration event here. */
type MeasurementSettings = {
  startMeasurement(consent: string): Promise<unknown>;
  stopMeasurement(consent: string): Promise<unknown>;
  logCompletedRegistration(): Promise<void>;
};

const nativeModule = () => (NativeModules as { FBSettings?: Partial<MeasurementSettings> }).FBSettings;

function measurementSettings(): MeasurementSettings | null {
  const module = nativeModule();
  if (!module || typeof module.startMeasurement !== 'function' || typeof module.stopMeasurement !== 'function'
      || typeof module.logCompletedRegistration !== 'function') return null;
  return module as MeasurementSettings;
}

function sdk(): MeasurementSettings {
  const module = measurementSettings();
  if (!module) throw new Error('The Meta measurement patch is not in this build.');
  return module;
}

/** A native call that never answers must not hold the consent controls. */
const NATIVE_TIMEOUT_MS = 10_000;

function answered<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The Meta SDK did not answer in time.')), NATIVE_TIMEOUT_MS);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const START_RESULTS: readonly unknown[] = ['started', 'nextLaunch', 'withdrawn'] satisfies StartResult[];

type PermissionResponse = { status: string; canAskAgain?: boolean };

function toTracking(response: PermissionResponse): Tracking {
  if (response.status !== 'granted' && response.status !== 'denied' && response.status !== 'undetermined') return null;
  return { status: response.status, canAskAgain: response.canAskAgain === true };
}

export const metaSdk: MetaMeasurementSdk = {
  available: () => (Platform.OS === 'android' || Platform.OS === 'ios') && measurementSettings() !== null,
  keepsWithdrawals: true,

  async getTracking() {
    if (Platform.OS !== 'ios') return null;
    const att = await import('expo-tracking-transparency');
    return toTracking(await answered(att.getTrackingPermissionsAsync()));
  },

  async requestTracking() {
    if (Platform.OS !== 'ios') return null;
    const att = await import('expo-tracking-transparency');
    if (AppState.currentState !== 'active') return toTracking(await answered(att.getTrackingPermissionsAsync()));
    return toTracking(await att.requestTrackingPermissionsAsync());
  },

  async start(consent) {
    const result = await answered(sdk().startMeasurement(consent));
    if (START_RESULTS.includes(result)) return result as StartResult;
    throw new Error('The Meta SDK answered the start unexpectedly.');
  },

  async stop(consent) {
    return (await answered(sdk().stopMeasurement(consent))) === true;
  },

  async logCompletedRegistration() {
    await sdk().logCompletedRegistration();
  },
};
