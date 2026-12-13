import { useEffect, useState } from 'react';
import {
  getLcuSettings,
  getLcuSnapshot,
  listenToLcu,
  setLcuSettings,
  type ChampSelect,
  type LcuConnection,
  type LcuSettings,
  type LcuSnapshot,
} from './lcu';

const connectionMessages: Record<LcuConnection, string> = {
  disconnected: '未接続',
  connecting: '接続中',
  connected: '接続済み',
};

function ChampSelectSummary({ draft }: { draft: ChampSelect }) {
  const [now, setNow] = useState(() => Date.now());
  const { timer } = draft;

  useEffect(() => {
    if (timer.endsAtMs === null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(interval);
  }, [timer.endsAtMs]);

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

  return (
    <>
      <p>
        チャンプセレクト · {timer.phase}
        {!timer.isInfinite && ` · 残り ${Math.ceil(remainingMs / 1000)} 秒`}
        {draft.assignedPosition && ` · ${draft.assignedPosition}`}
      </p>
      <p>
        ピック確定 · 味方 {allies.length} / 敵 {enemies.length}
      </p>
    </>
  );
}

export function LcuPanel() {
  const [snapshot, setSnapshot] = useState<LcuSnapshot>();
  const [settings, setSettings] = useState<LcuSettings>();
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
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
        if (active) setError(String(cause));
      }
    }

    void initialize();
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  async function saveSettings(next: LcuSettings) {
    setError('');
    setSaving(true);
    try {
      await setLcuSettings(next);
      setSettings(next);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSaving(false);
    }
  }

  const lockfilePath = path.trim() || null;
  const draft = snapshot?.champSelect;

  return (
    <section className="lcu-panel" aria-labelledby="lcu-heading">
      <h2 id="lcu-heading">League of Legends</h2>
      <div className="lcu-status" role="status">
        <p>
          LCU 接続 ·
          {snapshot ? connectionMessages[snapshot.connection] : '読み込み中'}
        </p>
        <p>ゲームフロー · {snapshot?.gameflow ?? '—'}</p>
      </div>
      {draft && <ChampSelectSummary draft={draft} />}
      <label className="lcu-toggle">
        <input
          type="checkbox"
          checked={settings?.autoAccept ?? false}
          disabled={!settings || saving}
          onChange={(event) => {
            if (settings) {
              void saveSettings({
                ...settings,
                autoAccept: event.target.checked,
              });
            }
          }}
        />
        マッチを自動承諾
      </label>
      <form
        className="lcu-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (settings && !saving && lockfilePath !== settings.lockfilePath) {
            void saveSettings({ ...settings, lockfilePath });
          }
        }}
      >
        <label htmlFor="lcu-lockfile">lockfile のパス（空欄で自動検出）</label>
        <div className="lcu-path">
          <input
            id="lcu-lockfile"
            type="text"
            spellCheck={false}
            autoComplete="off"
            value={path}
            disabled={!settings || saving}
            onChange={(event) => setPath(event.target.value)}
          />
          <button
            type="submit"
            className="secondary"
            disabled={
              !settings || saving || lockfilePath === settings.lockfilePath
            }
          >
            保存
          </button>
        </div>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
