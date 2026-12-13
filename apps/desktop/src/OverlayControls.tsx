import { invoke, isTauri } from '@tauri-apps/api/core';
import { useState } from 'react';

export function useOverlay() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const disabled = !isTauri() || busy;

  async function control(action: 'start' | 'stop') {
    if (disabled) return;
    setBusy(true);
    setMessage(action === 'start' ? '起動中…' : '停止中…');
    setError('');
    try {
      await invoke(action === 'start' ? 'start_overlay' : 'stop_overlay');
      setMessage(action === 'start' ? '起動しました。' : '停止しました。');
    } catch (cause) {
      setMessage('');
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return { control, disabled, message, error };
}

export function OverlayControls({
  overlay,
}: {
  overlay: ReturnType<typeof useOverlay>;
}) {
  const { disabled, control, message, error } = overlay;
  return (
    <>
      <div className="setting-row">
        <div>
          <p className="field-label">オーバーレイ</p>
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
    </>
  );
}
