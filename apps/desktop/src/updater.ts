import { Channel, invoke } from '@tauri-apps/api/core';

export type UpdateChannel = 'dev' | 'stable';

export interface UpdateSettings {
  channel: UpdateChannel;
  enabled: boolean;
  installerExitsApp: boolean;
}

export interface DownloadProgress {
  downloaded: number;
  total: number | null;
}

export function getUpdateSettings() {
  return invoke<UpdateSettings>('update_settings');
}

export function setUpdateChannel(channel: UpdateChannel) {
  return invoke<void>('set_update_channel', { channel });
}

export function checkUpdate() {
  return invoke<string | null>('check_update');
}

export function installUpdate(
  onProgress: (progress: DownloadProgress) => void,
) {
  const progress = new Channel<DownloadProgress>();
  progress.onmessage = onProgress;
  return invoke<void>('install_update', { onProgress: progress });
}
