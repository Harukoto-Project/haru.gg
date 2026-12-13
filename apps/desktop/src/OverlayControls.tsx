import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

export function useOverlay(visible: boolean) {
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const available = isTauri();
  const disabled = !available || busy;

  useEffect(() => {
    if (!visible || !available || busy) return;
    let active = true;
    let next: number;

    async function check() {
      try {
        const status = await invoke<boolean>('overlay_running');
        if (active) setRunning(status);
      } catch {
        if (active) setRunning(null);
      }
      if (active) next = window.setTimeout(() => void check(), 2000);
    }

    void check();
    return () => {
      active = false;
      window.clearTimeout(next);
    };
  }, [visible, available, busy]);

  async function control(action: 'start' | 'stop') {
    if (disabled) return;
    setBusy(true);
    setMessage(action === 'start' ? '起動中…' : '停止中…');
    setError('');
    try {
      await invoke(action === 'start' ? 'start_overlay' : 'stop_overlay');
      setRunning(action === 'start');
      setMessage(action === 'start' ? '起動しました。' : '停止しました。');
    } catch (cause) {
      setMessage('');
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return { control, available, disabled, running, message, error };
}

export function OverlayWorkspace({
  overlay,
}: {
  overlay: ReturnType<typeof useOverlay>;
}) {
  const { available, disabled, running, control, message, error } = overlay;
  const status = running === null ? '未確認' : running ? '稼働中' : '停止中';
  return (
    <section aria-labelledby="overlay-controls">
      <div className="section-bar">
        <h2 id="overlay-controls">プロセス</h2>
      </div>
      <div className="setting-row">
        <div>
          <p className="connection" role="status">
            <span
              className="status-dot"
              data-connected={running === true}
              aria-hidden="true"
            />
            <span className="field-label">
              {available ? status : 'ブラウザでは利用不可'}
            </span>
          </p>
          <p className="supporting">ゲーム画面に重ねて表示します。</p>
        </div>
        <div className="actions" role="group" aria-label="オーバーレイ操作">
          <button
            type="button"
            disabled={disabled}
            onClick={() => void control('start')}
          >
            起動
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void control('stop')}
          >
            停止
          </button>
        </div>
      </div>
      <p className="feedback" role="status" data-error={!!error}>
        {error || message}
      </p>
    </section>
  );
}
