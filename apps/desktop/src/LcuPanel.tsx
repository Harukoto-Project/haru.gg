import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import {
  getLcuSettings,
  getLcuSnapshot,
  listenToLcu,
  setLcuSettings,
  type LcuSettings,
  type LcuSnapshot,
} from './lcu';

const gameflowLabels: ReadonlyMap<string, string> = new Map([
  ['None', 'ロビーに参加していません'],
  ['Lobby', 'ロビー'],
  ['Matchmaking', 'マッチ検索中'],
  ['CheckedIntoTournament', 'トーナメントに参加済み'],
  ['ReadyCheck', 'マッチ成立'],
  ['ChampSelect', 'チャンプセレクト'],
  ['GameStart', '試合開始'],
  ['FailedToLaunch', '試合を起動できませんでした'],
  ['InProgress', '試合中'],
  ['Reconnect', '再接続待ち'],
  ['WaitingForStats', '試合結果を取得中…'],
  ['PreEndOfGame', '試合終了'],
  ['EndOfGame', '試合結果'],
  ['TerminatedInError', '試合が中断されました'],
]);

export function useLcu() {
  const [snapshot, setSnapshot] = useState<LcuSnapshot>();
  const [settings, setSettings] = useState<LcuSettings>();
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    target: 'connection' | 'auto-accept' | 'lockfile';
    message: string;
    tone: 'info' | 'danger' | 'success';
  }>();
  const [initializationFailed, setInitializationFailed] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;

    let active = true;
    let receivedEvent = false;
    let unlisten: (() => void) | undefined;

    async function initialize() {
      try {
        const stop = await listenToLcu((next) => {
          if (!active) return;
          receivedEvent = true;
          setSnapshot(next);
        });
        if (!active) {
          stop();
          return;
        }
        unlisten = stop;

        const [initial, saved] = await Promise.all([
          getLcuSnapshot(),
          getLcuSettings(),
        ]);
        if (!active) return;
        if (!receivedEvent) setSnapshot(initial);
        setSettings(saved);
        setPath(saved.lockfilePath ?? '');
      } catch (cause) {
        if (active) {
          setInitializationFailed(true);
          setFeedback({
            target: 'connection',
            tone: 'danger',
            message: String(cause),
          });
        }
      }
    }

    void initialize();
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const dirty = !!settings && (path.trim() || null) !== settings.lockfilePath;

  useEffect(() => {
    if (!dirty) return;
    function confirmExit(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', confirmExit);
    return () => window.removeEventListener('beforeunload', confirmExit);
  }, [dirty]);

  async function saveSettings(
    next: LcuSettings,
    target: 'auto-accept' | 'lockfile',
  ) {
    setFeedback({ target, tone: 'info', message: '保存中…' });
    setSaving(true);
    try {
      await setLcuSettings(next);
      setSettings(next);
      setFeedback({
        target,
        tone: 'success',
        message:
          target === 'auto-accept'
            ? next.autoAccept
              ? '自動承諾をオンにしました。'
              : '自動承諾をオフにしました。'
            : 'lockfile の設定を保存しました。',
      });
    } catch (cause) {
      setFeedback({ target, tone: 'danger', message: String(cause) });
    } finally {
      setSaving(false);
    }
  }

  function toggleAutoAccept() {
    if (settings && !saving) {
      return saveSettings(
        { ...settings, autoAccept: !settings.autoAccept },
        'auto-accept',
      );
    }
  }

  return {
    snapshot,
    settings,
    path,
    dirty,
    setPath,
    saving,
    feedback,
    initializationFailed,
    saveSettings,
    toggleAutoAccept,
  };
}

export type Lcu = ReturnType<typeof useLcu>;

export function gameflowLabel(gameflow: string | null | undefined) {
  return gameflow ? (gameflowLabels.get(gameflow) ?? gameflow) : '—';
}

function connectionLabel(lcu: Lcu) {
  switch (lcu.snapshot?.connection) {
    case 'connected':
      return '接続済み';
    case 'connecting':
      return '接続中…';
    case 'disconnected':
      return '未接続';
    default:
      return !isTauri() || lcu.initializationFailed
        ? '利用不可'
        : '読み込み中…';
  }
}

export function Connection({ lcu }: { lcu: Lcu }) {
  return (
    <span className="connection">
      <span
        className="status-dot"
        data-connected={lcu.snapshot?.connection === 'connected'}
        aria-hidden="true"
      />
      {connectionLabel(lcu)}
    </span>
  );
}

export function Feedback({ feedback }: { feedback: Lcu['feedback'] }) {
  return (
    <p
      className="feedback"
      role="status"
      data-error={feedback?.tone === 'danger'}
    >
      {feedback?.message}
    </p>
  );
}

export function AutoAccept({ lcu }: { lcu: Lcu }) {
  return (
    <>
      <label className="setting-row">
        <span>
          <span className="field-label">マッチを自動承諾</span>
          <span className="supporting" id="auto-accept-help">
            マッチ成立時に自動で承諾します。
          </span>
        </span>
        <input
          className="switch"
          type="checkbox"
          role="switch"
          name="auto-accept"
          aria-label="マッチを自動承諾"
          aria-describedby="auto-accept-help"
          checked={lcu.settings?.autoAccept ?? false}
          disabled={!lcu.settings || lcu.saving}
          onChange={() => void lcu.toggleAutoAccept()}
        />
      </label>
      <Feedback
        feedback={
          lcu.feedback?.target === 'auto-accept' ? lcu.feedback : undefined
        }
      />
    </>
  );
}

export function ClientSettings({ lcu }: { lcu: Lcu }) {
  const { settings, path, dirty, setPath, saving, feedback, saveSettings } =
    lcu;
  const lockfilePath = path.trim() || null;

  return (
    <>
      <form
        className="setting-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (settings && !saving && dirty) {
            void saveSettings({ ...settings, lockfilePath }, 'lockfile');
          }
        }}
      >
        <div>
          <label className="field-label" htmlFor="lcu-lockfile">
            lockfile のパス
          </label>
          <p className="supporting" id="lockfile-help">
            空欄の場合は自動で検出します。
          </p>
        </div>
        <div className="actions">
          <input
            id="lcu-lockfile"
            name="lockfile-path"
            type="text"
            spellCheck={false}
            autoComplete="off"
            placeholder="自動検出"
            aria-describedby="lockfile-help"
            value={path}
            disabled={!settings || saving}
            onChange={(event) => setPath(event.target.value)}
          />
          <button type="submit" disabled={!settings || saving || !dirty}>
            保存
          </button>
        </div>
      </form>
      <Feedback
        feedback={
          feedback?.target === 'lockfile' || feedback?.target === 'connection'
            ? feedback
            : undefined
        }
      />
    </>
  );
}
