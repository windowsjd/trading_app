import { Share } from 'react-native';

/** Opens the phone's own share sheet with a text. Resolves when it closes, shared or not; rejects when it cannot open. */
export async function shareText(message: string, title: string): Promise<void> {
  await Share.share({ message }, { dialogTitle: title });
}
