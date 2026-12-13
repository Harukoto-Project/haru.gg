import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import {
  getLcuSettings,
  getLcuSnapshot,
  listenToLcu,
  setLcuSettings,
  type ChampSelect,
  type LcuSettings,
  type LcuSnapshot,
} from './lcu';

const connections = {
  disconnected: { label: '未接続', tone: 'warning' },
  connecting: { label: '接続中…', tone: 'info' },
  connected: { label: '接続済み', tone: 'success' },
};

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

const draftPhases: ReadonlyMap<string, string> = new Map([
  ['PLANNING', '準備'],
  ['BAN_PICK', 'バン・ピック'],
  ['FINALIZATION', '最終調整'],
]);

const positions: ReadonlyMap<string, string> = new Map([
  ['top', 'トップ'],
  ['jungle', 'ジャングル'],
  ['middle', 'ミッド'],
  ['bottom', 'ボット'],
  ['utility', 'サポート'],
]);

const number = new Intl.NumberFormat('ja-JP');

function ChampSelectSummary({ draft }: { draft: ChampSelect }) {
  const [now, setNow] = useState(() => Date.now());
  const { timer } = draft;

  useEffect(() => {
    if (timer.isInfinite || timer.endsAtMs === null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(interval);
  }, [timer.endsAtMs, timer.isInfinite]);

  const remainingMs =
    timer.endsAtMs === null
      ? timer.remainingMs
      : Math.max(0, timer.endsAtMs - now);
  const allies = draft.allies.filter(
    (player) => player.pickedChampionId !== null,
  );
  const enemies = draft.enemies.filter(
    (player) => player.pickedChampionId !== null,
  );
  const phase = draftPhases.get(timer.phase) ?? timer.phase;
  const position = draft.assignedPosition;

  return (
    <div className="draft">
      <dl className="draft-facts">
        <div>
          <dt>選択フェーズ</dt>
          <dd>
            <span role="status" aria-live="polite">
              {phase}
            </span>
          </dd>
        </div>
        {position && (
          <div>
            <dt>担当ポジション</dt>
            <dd>{positions.get(position) ?? position}</dd>
          </div>
        )}
        <div>
          <dt>ピック確定</dt>
          <dd className="numeric">
            味方 {number.format(allies.length)} / 敵{' '}
            {number.format(enemies.length)}
          </dd>
        </div>
      </dl>
      {!timer.isInfinite && (
        <p className="draft-time" role="timer">
          <span>残り</span>
          <strong className="numeric">
            {number.format(Math.ceil(remainingMs / 1000))}
          </strong>
          <span>秒</span>
        </p>
      )}
    </div>
  );
}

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

  return {
    snapshot,
    settings,
    path,
    setPath,
    saving,
    feedback,
    initializationFailed,
    saveSettings,
  };
}

type Lcu = ReturnType<typeof useLcu>;

function Feedback({ feedback }: { feedback: Lcu['feedback'] }) {
  return (
    <p
      className="feedback"
      role="status"
      aria-live="polite"
      data-tone={feedback?.tone}
    >
      {feedback?.message}
    </p>
  );
}

export function ClientStatus({
  snapshot,
  unavailable,
}: {
  snapshot: LcuSnapshot | undefined;
  unavailable: boolean;
}) {
  const browser = !isTauri();
  const connection = snapshot
    ? connections[snapshot.connection]
    : {
        label: browser || unavailable ? '利用不可' : '読み込み中…',
        tone: browser || unavailable ? undefined : 'info',
      };
  const gameflow = snapshot?.gameflow;
  const starting = snapshot?.connection === 'disconnected' && !gameflow;
  let phase = '進行状況を取得できません';
  if (gameflow) {
    phase = gameflowLabels.get(gameflow) ?? gameflow;
  } else if (starting) {
    phase = 'クライアントの起動を待っています';
  } else if (snapshot?.connection === 'connecting') {
    phase = 'クライアントに接続しています';
  } else if (!snapshot && !browser && !unavailable) {
    phase = '進行状況を読み込み中…';
  }

  return (
    <section aria-labelledby="match-heading">
      <h2 id="match-heading">ゲームの進行状況</h2>
      <div className="panel match-panel">
        <div className="match-overview" role="status" aria-live="polite">
          <div className="stack-small">
            <p className="match-phase">{phase}</p>
            {starting && (
              <p className="supporting">
                League of Legends を起動すると自動で接続します。
              </p>
            )}
          </div>
          <p className="connection" data-tone={connection.tone}>
            <span className="status-dot" aria-hidden="true" />
            <span>LCU {connection.label}</span>
          </p>
        </div>
        {snapshot?.champSelect && (
          <ChampSelectSummary draft={snapshot.champSelect} />
        )}
      </div>
    </section>
  );
}

export function AutoAccept({ lcu }: { lcu: Lcu }) {
  const { settings, saving, feedback, saveSettings } = lcu;

  return (
    <div className="toggle-row">
      <label className="setting-row toggle-label">
        <span className="stack-small">
          <span className="field-label" id="auto-accept-label">
            マッチを自動承諾
          </span>
          <span className="supporting" id="auto-accept-help">
            マッチ成立時に自動で承諾します。
          </span>
        </span>
        <input
          className="switch"
          type="checkbox"
          role="switch"
          name="auto-accept"
          aria-labelledby="auto-accept-label"
          aria-describedby="auto-accept-help"
          checked={settings?.autoAccept ?? false}
          disabled={!settings || saving}
          onChange={(event) => {
            if (settings) {
              void saveSettings(
                { ...settings, autoAccept: event.target.checked },
                'auto-accept',
              );
            }
          }}
        />
      </label>
      <Feedback
        feedback={
          feedback?.target === 'auto-accept' ||
          feedback?.target === 'connection'
            ? feedback
            : undefined
        }
      />
    </div>
  );
}

export function ClientSettings({ lcu }: { lcu: Lcu }) {
  const { settings, path, setPath, saving, feedback, saveSettings } = lcu;
  const lockfilePath = path.trim() || null;

  return (
    <section aria-labelledby="client-settings">
      <h2 id="client-settings">クライアント接続</h2>
      <form
        className="panel field-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (settings && !saving && lockfilePath !== settings.lockfilePath) {
            void saveSettings({ ...settings, lockfilePath }, 'lockfile');
          }
        }}
      >
        <div className="stack-small">
          <label className="field-label" htmlFor="lcu-lockfile">
            lockfile のパス
          </label>
          <p className="supporting" id="lockfile-help">
            空欄にすると自動で検出します。手動で指定する場合は、lockfile
            までのパスを入力してください。
          </p>
        </div>
        <div className="field-actions">
          <input
            id="lcu-lockfile"
            name="lockfile-path"
            type="text"
            spellCheck={false}
            autoComplete="off"
            aria-describedby="lockfile-help"
            value={path}
            disabled={!settings || saving}
            onChange={(event) => setPath(event.target.value)}
          />
          <button
            type="submit"
            disabled={
              !settings || saving || lockfilePath === settings.lockfilePath
            }
          >
            保存
          </button>
        </div>
        <Feedback
          feedback={
            feedback?.target === 'lockfile' || feedback?.target === 'connection'
              ? feedback
              : undefined
          }
        />
      </form>
    </section>
  );
}
