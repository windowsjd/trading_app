import { TurboModuleRegistry, type TurboModule } from 'react-native';

interface ClipboardModule extends TurboModule {
  setString: (text: string) => void;
}

/** Copies with React Native's own built-in module; false when it could not. */
export function copyText(text: string): boolean {
  try {
    const clipboard = TurboModuleRegistry.get<ClipboardModule>('Clipboard');
    clipboard?.setString(text);
    return !!clipboard;
  } catch {
    return false;
  }
}
