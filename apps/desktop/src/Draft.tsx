import * as ContextMenu from '@radix-ui/react-context-menu';
import { useEffect, useRef, useState } from 'react';
import { Champion } from './Champions';
import { Icon } from './Icon';
import type { ChampSelect } from './lcu';

const teams = [
  { key: 'allies', bans: 'allyBans', label: '味方' },
  { key: 'enemies', bans: 'enemyBans', label: '敵' },
] as const;

const phases: ReadonlyMap<string, string> = new Map([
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

export function positionLabel(position: string | null) {
  return position ? (positions.get(position) ?? position) : '—';
}

export function draftPlayers(draft: ChampSelect) {
  return teams.flatMap((team) =>
    draft[team.key].map((player, slot) => ({
      ...player,
      slot: slot + 1,
      team,
      id: `${team.key}-${player.cellId}`,
      local: team.key === 'allies' && player.cellId === draft.localPlayerCellId,
    })),
  );
}

export type DraftPlayer = ReturnType<typeof draftPlayers>[number];

function DraftTimer({ timer }: { timer: ChampSelect['timer'] }) {
  const [now, setNow] = useState(() => Date.now());
  const { isInfinite, endsAtMs, remainingMs } = timer;

  useEffect(() => {
    if (isInfinite || endsAtMs === null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(interval);
  }, [endsAtMs, isInfinite]);

  if (isInfinite)
    return (
      <span className="timer">
        <Icon name="clock" /> 時間制限なし
      </span>
    );
  const remainingSeconds = Math.ceil(
    Math.max(0, Math.min(remainingMs, (endsAtMs ?? now + remainingMs) - now)) /
      1000,
  );
  const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const seconds = String(remainingSeconds % 60).padStart(2, '0');

  return (
    <span className="timer" role="timer" aria-label="残り時間">
      <Icon name="clock" />{' '}
      <span className="numeric">
        {minutes}:{seconds}
      </span>
    </span>
  );
}

export function DraftPhase({ draft }: { draft: ChampSelect }) {
  return (
    <div className="draft-phase" aria-label="セレクトの進行状況">
      <span className="phase-label">
        {phases.get(draft.timer.phase) ?? draft.timer.phase}
      </span>
      {draft.assignedPosition && (
        <span className="subtle">
          担当 <strong>{positionLabel(draft.assignedPosition)}</strong>
        </span>
      )}
      <DraftTimer timer={draft.timer} />
    </div>
  );
}

export function Draft({
  draft,
  selected,
  select,
  inspect,
}: {
  draft: ChampSelect;
  selected: DraftPlayer | undefined;
  select: (id: string) => void;
  inspect: (id: string) => void;
}) {
  const players = draftPlayers(draft);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  return (
    <>
      <div className="draft-teams">
        {teams.map((team) => {
          const rows = players.filter((player) => player.team === team);
          return (
            <section
              key={team.key}
              className="team-section"
              data-team={team.key}
              aria-labelledby={`${team.key}-heading`}
            >
              <div className="section-bar">
                <h2 id={`${team.key}-heading`}>{team.label}</h2>
                <span className="numeric subtle">
                  確定{' '}
                  {rows.filter((row) => row.pickedChampionId !== null).length}/
                  {rows.length}
                </span>
              </div>
              {rows.length ? (
                <>
                  <div
                    className="column-head player-columns"
                    aria-hidden="true"
                  >
                    <span>#</span>
                    <span>ポジション</span>
                    <span>チャンピオン</span>
                    <span>ピック</span>
                  </div>
                  <ul aria-label={`${team.label}のプレイヤー`}>
                    {rows.map((player) => {
                      const active = player.id === selected?.id;
                      const champion =
                        player.pickedChampionId ?? player.hoveredChampionId;
                      const state =
                        player.pickedChampionId !== null
                          ? '確定'
                          : player.isPicking
                            ? '選択中'
                            : champion !== null
                              ? 'ホバー'
                              : '未選択';
                      return (
                        <li key={player.id}>
                          <ContextMenu.Root
                            onOpenChange={(open) => {
                              if (open) select(player.id);
                            }}
                          >
                            <ContextMenu.Trigger asChild>
                              <button
                                type="button"
                                className="player-row player-columns"
                                data-local={player.local}
                                ref={(element) => {
                                  if (element)
                                    buttons.current.set(player.id, element);
                                  else buttons.current.delete(player.id);
                                }}
                                aria-pressed={active}
                                tabIndex={active ? 0 : -1}
                                onFocus={() => select(player.id)}
                                onClick={(event) => {
                                  if (event.detail === 0) inspect(player.id);
                                  else select(player.id);
                                }}
                                onKeyDown={(event) => {
                                  if (
                                    event.key === 'ContextMenu' ||
                                    (event.shiftKey && event.key === 'F10')
                                  ) {
                                    event.preventDefault();
                                    const row = event.currentTarget;
                                    const { left, bottom } =
                                      row.getBoundingClientRect();
                                    row.dispatchEvent(
                                      new MouseEvent('contextmenu', {
                                        bubbles: true,
                                        cancelable: true,
                                        button: 2,
                                        clientX: left + 16,
                                        clientY: bottom,
                                      }),
                                    );
                                    return;
                                  }
                                  const index = players.findIndex(
                                    ({ id }) => id === player.id,
                                  );
                                  const otherTeam = players.filter(
                                    (row) => row.team !== player.team,
                                  );
                                  const opposite =
                                    otherTeam[
                                      Math.min(player.slot, otherTeam.length) -
                                        1
                                    ];
                                  const target = {
                                    ArrowDown: index + 1,
                                    ArrowUp: index - 1,
                                    ArrowLeft:
                                      team.key === 'enemies'
                                        ? players.indexOf(opposite)
                                        : index,
                                    ArrowRight:
                                      team.key === 'allies'
                                        ? players.indexOf(opposite)
                                        : index,
                                    Home: 0,
                                    End: players.length - 1,
                                  }[event.key];
                                  if (target === undefined) return;
                                  event.preventDefault();
                                  if (target < 0) return;
                                  const next =
                                    players[
                                      Math.max(
                                        0,
                                        Math.min(target, players.length - 1),
                                      )
                                    ];
                                  buttons.current.get(next.id)?.focus();
                                }}
                              >
                                <span className="numeric player-slot">
                                  {player.slot}
                                </span>
                                <span className="player-position">
                                  {positionLabel(player.assignedPosition)}
                                  {player.local && (
                                    <span className="local-player">自分</span>
                                  )}
                                </span>
                                <Champion id={champion} />
                                <span
                                  className="pick-state"
                                  data-picking={player.isPicking}
                                >
                                  {player.pickedChampionId !== null && (
                                    <Icon name="check" />
                                  )}
                                  {state}
                                </span>
                              </button>
                            </ContextMenu.Trigger>
                            <ContextMenu.Portal>
                              <ContextMenu.Content
                                className="context-menu"
                                onCloseAutoFocus={(event) => {
                                  event.preventDefault();
                                  buttons.current.get(player.id)?.focus();
                                }}
                              >
                                <ContextMenu.Item
                                  className="menu-item"
                                  onSelect={() => inspect(player.id)}
                                >
                                  インスペクタで表示 <kbd>Enter</kbd>
                                </ContextMenu.Item>
                              </ContextMenu.Content>
                            </ContextMenu.Portal>
                          </ContextMenu.Root>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <p className="empty-row">プレイヤー情報はありません。</p>
              )}
            </section>
          );
        })}
      </div>
      <section className="bans" aria-labelledby="bans-heading">
        <div className="section-bar">
          <h2 id="bans-heading">
            <Icon name="ban" /> バン
          </h2>
        </div>
        <div className="draft-teams bans-list">
          {teams.map((team) => (
            <div key={team.key} data-team={team.key} className="ban-team">
              <span className="subtle">{team.label}</span>
              {draft[team.bans].length ? (
                <ul
                  className="ban-champions"
                  aria-label={`${team.label}のバン`}
                >
                  {draft[team.bans].map((id) => (
                    <li key={id}>
                      <Champion id={id} />
                    </li>
                  ))}
                </ul>
              ) : (
                <span>なし</span>
              )}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
