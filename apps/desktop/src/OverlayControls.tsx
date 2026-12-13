import { invoke, isTauri } from '@tauri-apps/api/core';
import { useState } from 'react';

export function OverlayControls() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function controlOverlay(action: 'start' | 'stop') {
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

  const disabled = !isTauri() || busy;

  return (
    <div className="setting-row">
      <div className="stack-small">
        <h3 className="field-label">オーバーレイ</h3>
        <p className="supporting">ゲーム画面に重ねて表示します。</p>
        <p
          className="supporting feedback"
          data-tone="info"
          role="status"
          aria-live="polite"
        >
          {message}
        </p>
        {error && (
          <p className="feedback" data-tone="danger" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="actions" role="group" aria-label="オーバーレイ操作">
        <button
          type="button"
          disabled={disabled}
          onClick={() => void controlOverlay('start')}
        >
          起動
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => void controlOverlay('stop')}
        >
          停止
        </button>
      </div>
    </div>
  );
}
