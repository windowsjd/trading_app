import AsyncStorage from '@react-native-async-storage/async-storage';
import { parsePendingInvite, type PendingInvite } from './inviteLink.ts';

/**
 * The invitation this device still has to show. Kept across a restart: signing
 * up may lead through a mail app, and the system may end the app meanwhile. It
 * belongs to the device, not to an account. Storage that fails only loses the
 * restart; the running app keeps its own copy.
 */
const KEY = 'friendLeague:pendingInvite:v1';

export async function readPendingInvite(): Promise<PendingInvite | null> {
  try {
    return parsePendingInvite(await AsyncStorage.getItem(KEY), Date.now());
  } catch {
    return null;
  }
}

export async function writePendingInvite(invite: PendingInvite | null): Promise<void> {
  try {
    if (invite) await AsyncStorage.setItem(KEY, JSON.stringify(invite));
    else await AsyncStorage.removeItem(KEY);
  } catch {
    // The running app keeps its own copy.
  }
}
