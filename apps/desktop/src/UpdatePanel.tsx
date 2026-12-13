import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { useEffect, useState } from 'react';
import {
  checkUpdate,
  getUpdateSettings,
  installUpdate,
  setUpdateChannel,
  type DownloadProgress,
  type UpdateChannel,
  type UpdateSettings,
} from './updater';

type Status =
  | 'loading'
  | 'saving'
  | 'checking'
  | 'current'
  | 'available'
  | 'installing'
  | 'ready'
  | 'browser'
  | 'disabled'
  | 'error';

const messages: Record<Status, string> = {
  loading: '設定を読み込み中…',
  saving: 'チャンネルを保存中…',
  checking: '更新を確認中…',
  current: 'このチャンネルに新しい更新はありません。',
  available: '更新があります。',
  installing: '更新をダウンロードしてインストール中…',
  ready: '更新を適用しました。再起動してください。',
  browser: '更新の確認はデスクトップアプリで行えます。',
  disabled: 'このビルドでは自動更新を利用できません。',
  error: '操作を完了できませんでした。',
};

const percent = new Intl.NumberFormat('ja-JP', { style: 'percent' });
const downloadedBytes = new Intl.NumberFormat('ja-JP', {
  style: 'unit',
  unit: 'byte',
});

export function useUpdater() {
  const [version, setVersion] = useState('');
  const [settings, setSettings] = useState<UpdateSettings>();
  const [available, setAvailable] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(() =>
    isTauri() ? 'loading' : 'browser',
  );
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<DownloadProgress>();
  const busy = ['loading', 'saving', 'checking', 'installing'].includes(status);

  const canCheck = !!settings?.enabled && !busy && status !== 'ready';
  const canChange = !!settings && !busy && status !== 'ready';
  const canInstall = canCheck && !!available;

  function showError(cause: unknown) {
    setError(String(cause));
    setStatus('error');
  }

  async function refreshUpdate() {
    setAvailable(null);
    setError('');
    setStatus('checking');
    try {
      const updatedVersion = await checkUpdate();
      setAvailable(updatedVersion);
      setStatus(updatedVersion ? 'available' : 'current');
    } catch (cause) {
      showError(cause);
    }
  }

  useEffect(() => {
    if (!isTauri()) return;

    let active = true;

    async function initialize() {
      try {
        const [currentVersion, storedSettings] = await Promise.all([
          getVersion(),
          getUpdateSettings(),
        ]);
        if (!active) return;

        setVersion(currentVersion);
        setSettings(storedSettings);
        if (!storedSettings.enabled) {
          setStatus('disabled');
          return;
        }

        setStatus('checking');
        const updatedVersion = await checkUpdate();
        if (!active) return;

        setAvailable(updatedVersion);
        setStatus(updatedVersion ? 'available' : 'current');
      } catch (cause) {
        if (active) showError(cause);
      }
    }

    void initialize();
    return () => {
      active = false;
    };
  }, []);

  async function changeChannel(channel: UpdateChannel) {
    if (!settings || !canChange || settings.channel === channel) return;

    setError('');
    setStatus('saving');
    try {
      await setUpdateChannel(channel);
      setSettings({ ...settings, channel });
      if (settings.enabled) {
        await refreshUpdate();
      } else {
        setStatus('disabled');
      }
    } catch (cause) {
      showError(cause);
    }
  }

  async function applyUpdate() {
    if (!canInstall) return;
    setError('');
    setProgress(undefined);
    setStatus('installing');
    try {
      await installUpdate(setProgress);
      if (!settings?.installerExitsApp) setStatus('ready');
    } catch (cause) {
      showError(cause);
    }
  }

  async function restart() {
    if (status !== 'ready') return;
    setError('');
    try {
      await relaunch();
    } catch (cause) {
      setError(String(cause));
    }
  }

  const progressText = progress?.total
    ? percent.format(Math.min(1, progress.downloaded / progress.total))
    : progress
      ? downloadedBytes.format(progress.downloaded)
      : '開始中…';
  const statusText =
    status === 'installing' && settings?.installerExitsApp
      ? 'ダウンロード後にインストーラーを起動し、Haru.GG を終了します。'
      : messages[status];

  return {
    version,
    settings,
    available,
    status,
    statusText,
    error,
    progress,
    progressText,
    canChange,
    canCheck,
    canInstall,
    changeChannel,
    applyUpdate,
    restart,
    check: () => (canCheck ? refreshUpdate() : undefined),
  };
}

export function UpdatePanel({
  update,
}: {
  update: ReturnType<typeof useUpdater>;
}) {
  return (
    <>
      <div className="setting-row">
        <div>
          <label className="field-label" htmlFor="update-channel">
            配信チャンネル
          </label>
          <p className="supporting" id="channel-help">
            受け取る更新の種類を選びます。
          </p>
        </div>
        <select
          id="update-channel"
          name="update-channel"
          aria-describedby="channel-help"
          value={update.settings?.channel ?? ''}
          disabled={!update.canChange}
          onChange={(event) =>
            void update.changeChannel(
              event.target.value === 'stable' ? 'stable' : 'dev',
            )
          }
        >
          {!update.settings && <option value="">未取得</option>}
          <option value="dev">Dev（開発版）</option>
          <option value="stable">Stable（正式版）</option>
        </select>
      </div>
      <div className="setting-row">
        <div>
          <p className="field-label">
            バージョン{' '}
            {update.version && (
              <bdi className="numeric" translate="no">
                v{update.version}
              </bdi>
            )}
          </p>
          <p className="supporting" role="status">
            {update.statusText}
            {update.available && update.status !== 'ready' && (
              <>
                {' '}
                <bdi className="numeric" translate="no">
                  v{update.available}
                </bdi>
              </>
            )}
          </p>
        </div>
        <div className="actions update-actions">
          {update.status === 'ready' ? (
            <button
              type="button"
              className="primary"
              onClick={() => void update.restart()}
            >
              再起動
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={!update.canCheck}
                onClick={() => void update.check()}
              >
                更新を確認
              </button>
              {update.available && (
                <button
                  type="button"
                  className="primary"
                  disabled={!update.canInstall}
                  onClick={() => void update.applyUpdate()}
                >
                  ダウンロードしてインストール
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {update.status === 'installing' && (
        <div className="download-progress">
          <progress
            aria-label="ダウンロード進捗"
            max={update.progress?.total ?? undefined}
            value={
              update.progress?.total ? update.progress.downloaded : undefined
            }
          />
          <span className="numeric">{update.progressText}</span>
        </div>
      )}
      <p className="feedback" role="status" data-error="true">
        {update.error}
      </p>
    </>
  );
}
