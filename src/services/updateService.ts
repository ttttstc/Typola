import type { Update } from '@tauri-apps/plugin-updater';

// GitHub release metadata may cross two redirects and have a slow first TLS
// connection, especially on Windows networks with a system proxy.
const UPDATE_CHECK_TIMEOUT_MS = 30_000;
export const DEVELOPMENT_APP_VERSION = 'dev';
export const TYPOLA_RELEASES_URL = 'https://github.com/ttttstc/Typola/releases';

export type UpdateSource = 'auto' | 'manual';
export type DistributionKind = 'installed' | 'portable';

export type UpdateCheckResult =
  | { status: 'unsupported' }
  | { status: 'not-available' }
  | { status: 'available'; update: Update; version: string; date?: string; body?: string }
  | { status: 'error'; message: string };

type AvailableUpdate = Extract<UpdateCheckResult, { status: 'available' }>;
let pendingUpdateCheck: Promise<UpdateCheckResult> | null = null;

export type AppUpdateState =
  | { phase: 'idle' }
  | { phase: 'checking'; source: UpdateSource }
  | { phase: 'available'; source: UpdateSource; update: AvailableUpdate }
  | { phase: 'ignored'; source: UpdateSource; update: AvailableUpdate }
  | { phase: 'error'; source: UpdateSource; update?: AvailableUpdate; message: string };

export function isTauriRuntime(): boolean {
  return '__TAURI_INTERNALS__' in window;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '更新检查失败';
}

export async function getCurrentAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return DEVELOPMENT_APP_VERSION;
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    return await getVersion();
  } catch {
    return DEVELOPMENT_APP_VERSION;
  }
}

export async function getDistributionKind(): Promise<DistributionKind> {
  if (!isTauriRuntime()) return 'installed';
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DistributionKind>('get_distribution_kind');
}

export async function openReleaseForVersion(version: string): Promise<void> {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(`${TYPOLA_RELEASES_URL}/tag/v${encodeURIComponent(version)}`);
}

async function performUpdateCheck(): Promise<UpdateCheckResult> {
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check({ timeout: UPDATE_CHECK_TIMEOUT_MS });
    if (!update) return { status: 'not-available' };
    return {
      status: 'available',
      update,
      version: update.version,
      date: update.date,
      body: update.body,
    };
  } catch (error) {
    return { status: 'error', message: toErrorMessage(error) };
  }
}

export function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) return Promise.resolve({ status: 'unsupported' });
  if (pendingUpdateCheck) return pendingUpdateCheck;
  pendingUpdateCheck = performUpdateCheck().finally(() => {
    pendingUpdateCheck = null;
  });
  return pendingUpdateCheck;
}
