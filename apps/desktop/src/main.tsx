import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LcuPanel } from './LcuPanel';
import {
  checkUpdate,
  getUpdateSettings,
  installUpdate,
  setUpdateChannel,
  type DownloadProgress,
  type UpdateChannel,
  type UpdateSettings,
} from './updater';
import './style.css';

type Status =
  | 'loading'
  | 'saving'
  | 'checking'
  | 'current'
  | 'available'
  | 'installing'
  | 'ready'
  | 'disabled'
  | 'error';

const messages: Record<Status, string> = {
  loading: '設定を読み込んでいます。',
  saving: 'チャンネルを保存しています。',
  checking: '更新を確認しています。',
  current: 'このチャンネルに新しい更新はありません。',
  available: '新しいバージョンを利用できます。',
  installing: '更新をダウンロードしてインストールしています。',
  ready: '更新を適用しました。再起動してください。',
  disabled: 'このビルドでは自動更新を利用できません。',
  error: '操作を完了できませんでした。',
};

function App() {
  const [version, setVersion] = useState('');
  const [settings, setSettings] = useState<UpdateSettings>();
  const [available, setAvailable] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('loading');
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
    <main>
      <header>
        <h1>Haru.GG</h1>
        {version && <span className="version">v{version}</span>}
      </header>
      <section aria-labelledby="updates">
        <h2 id="updates">ソフトウェア更新</h2>
        <div className="channel">
          <label htmlFor="update-channel">配信チャンネル</label>
          <select
            id="update-channel"
            value={settings?.channel ?? 'dev'}
            disabled={!settings || busy || status === 'ready'}
            onChange={(event) => {
              const channel =
                event.target.value === 'stable' ? 'stable' : 'dev';
              void changeChannel(channel);
            }}
          >
            <option value="dev">Dev（開発版）</option>
            <option value="stable">Stable（正式版）</option>
          </select>
        </div>
        <div className="status" role="status">
          <p>
            {status === 'installing' && settings?.installerExitsApp
              ? 'ダウンロード後にインストーラを起動し、Haru.GG を終了します。'
              : messages[status]}
          </p>
          {available && status !== 'ready' && (
            <span className="version">v{available}</span>
          )}
        </div>
        {status === 'installing' && (
          <progress
            aria-label="ダウンロードの進み具合"
            max={progress?.total || undefined}
            value={progress?.total ? progress.downloaded : undefined}
          />
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          {status === 'ready' ? (
            <button type="button" onClick={() => void restart()}>
              再起動
            </button>
          ) : (
            <>
              <button
                type="button"
                className={available ? 'secondary' : undefined}
                disabled={!settings?.enabled || busy}
                onClick={() => void refreshUpdate()}
              >
                更新を確認
              </button>
              {available && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void applyUpdate()}
                >
                  ダウンロードしてインストール
                </button>
              )}
            </>
          )}
        </div>
      </section>
      <LcuPanel />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
