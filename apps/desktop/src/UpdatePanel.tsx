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

export function UpdatePanel({
  version,
  onVersion,
}: {
  version: string;
  onVersion: (value: string) => void;
}) {
  const [settings, setSettings] = useState<UpdateSettings>();
  const [available, setAvailable] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(() =>
    isTauri() ? 'loading' : 'browser',
  );
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<DownloadProgress>();
  const busy = ['loading', 'saving', 'checking', 'installing'].includes(status);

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

        onVersion(currentVersion);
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
  }, [onVersion]);

  async function changeChannel(channel: UpdateChannel) {
    if (!settings || settings.channel === channel) return;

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
    setError('');
    try {
      await relaunch();
    } catch (cause) {
      setError(String(cause));
    }
  }

  return (
    <section aria-labelledby="updates">
      <h2 id="updates">アプリの更新</h2>
      <div className="panel divided">
        <div className="setting-row">
          <div className="stack-small">
            <label className="field-label" htmlFor="update-channel">
              配信チャンネル
            </label>
            <p className="supporting">受け取るアップデートの種類を選びます。</p>
          </div>
          <select
            id="update-channel"
            name="update-channel"
            value={settings?.channel ?? ''}
            disabled={!settings || busy || status === 'ready'}
            onChange={(event) => {
              const channel =
                event.target.value === 'stable' ? 'stable' : 'dev';
              void changeChannel(channel);
            }}
          >
            {!settings && <option value="">未取得</option>}
            <option value="dev">Dev（開発版）</option>
            <option value="stable">Stable（正式版）</option>
          </select>
        </div>
        <div className="update-details">
          <div className="setting-row update-row">
            <div className="stack-small">
              {version && (
                <p className="version-line field-label">
                  現在のバージョン
                  <bdi className="version" translate="no">
                    v{version}
                  </bdi>
                </p>
              )}
              <p
                className="supporting version-line"
                role="status"
                aria-live="polite"
                data-tone={
                  status === 'ready'
                    ? 'success'
                    : status === 'available'
                      ? 'info'
                      : undefined
                }
              >
                {status === 'installing' && settings?.installerExitsApp ? (
                  'ダウンロード後にインストーラーを起動し、Haru.GG を終了します。'
                ) : (
                  <span>{messages[status]}</span>
                )}
                {available && status !== 'ready' && (
                  <bdi className="version" translate="no">
                    v{available}
                  </bdi>
                )}
              </p>
            </div>
            <div className="actions">
              {status === 'ready' ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => void restart()}
                >
                  再起動
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!settings?.enabled || busy}
                    onClick={() => void refreshUpdate()}
                  >
                    更新を確認
                  </button>
                  {available && (
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void applyUpdate()}
                    >
                      ダウンロードしてインストール
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          {status === 'installing' && (
            <div className="download-progress">
              {progress?.total ? (
                <>
                  <progress
                    aria-label="ダウンロード進捗"
                    max={progress.total}
                    value={progress.downloaded}
                  />
                  <span className="numeric" aria-hidden="true">
                    {percent.format(
                      Math.min(1, progress.downloaded / progress.total),
                    )}
                  </span>
                </>
              ) : (
                <>
                  <progress aria-label="ダウンロード進捗" />
                  <p className="supporting numeric">
                    {progress
                      ? downloadedBytes.format(progress.downloaded)
                      : 'ダウンロードを開始中…'}
                  </p>
                </>
              )}
            </div>
          )}
          {error && (
            <p className="feedback" role="alert" data-tone="danger">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
