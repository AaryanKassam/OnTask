// Null in Expo Go, on Android and on the web, where apps can't be locked.
import { requireOptionalNativeModule } from 'expo';

export interface NativeLockStatus {
  access: 'undetermined' | 'denied' | 'approved';
  kept: number; // apps that stay open
  latentSeen: number | null; // when a Latent automation last ran
  error: string | null;
}

interface OnTaskLockModule {
  status(): NativeLockStatus;
  requestAccess(): Promise<NativeLockStatus['access']>;
  pickKept(): Promise<boolean>;
  apply(session: string | null): void;
  session(): string | null;
  setLatentPlan(session: string | null): void;
}

export default requireOptionalNativeModule<OnTaskLockModule>('OnTaskLock');
