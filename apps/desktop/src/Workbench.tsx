import { isTauri } from '@tauri-apps/api/core';
import type { ReactNode } from 'react';
import { Champion } from './Champions';
import { positionLabel, type DraftPlayer } from './Draft';
import { Icon, type IconName } from './Icon';
import {
  AutoAccept,
  Connection,
  Feedback,
  gameflowLabel,
  type Lcu,
} from './LcuPanel';

export const modifier = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';

function iconLabel(label: string, shortcut?: string) {
  return shortcut ? `${label} (${shortcut})` : label;
}

export function ToolbarButton({
  icon,
  label,
  shortcut,
  execute,
  disabled,
  pressed,
}: {
  icon: IconName;
  label: string;
  shortcut?: string;
  execute: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <span className="tool" title={iconLabel(label, shortcut)}>
      <button
        type="button"
        className="icon-button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={execute}
      >
        <Icon name={icon} />
      </button>
    </span>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {rows.map(([name, value]) => (
        <div className="fact" key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Inspector({
  lcu,
  player,
  close,
}: {
  lcu: Lcu;
  player?: DraftPlayer;
  close: () => void;
}) {
  return (
    <aside
      className="inspector"
      id="inspector"
      aria-labelledby="inspector-title"
    >
      <header className="pane-header">
        <h2 id="inspector-title">インスペクタ</h2>
        <ToolbarButton
          icon="close"
          label="インスペクタを閉じる"
          shortcut={`${modifier}I`}
          execute={close}
        />
      </header>
      {player ? (
        <>
          <div className="inspector-subject" data-team={player.team.key}>
            <Icon name="player" />
            <span>
              {player.team.label} / プレイヤー{' '}
              <bdi className="numeric">{player.slot}</bdi>
            </span>
          </div>
          <Facts
            rows={[
              ['セル ID', <bdi className="numeric">{player.cellId}</bdi>],
              ['担当', positionLabel(player.assignedPosition)],
              [
                player.isPicking ? '選択中' : 'ホバー',
                player.hoveredChampionId === null ? (
                  '—'
                ) : (
                  <Champion id={player.hoveredChampionId} />
                ),
              ],
              [
                '確定',
                player.pickedChampionId === null ? (
                  '—'
                ) : (
                  <Champion id={player.pickedChampionId} />
                ),
              ],
            ]}
          />
        </>
      ) : (
        <>
          <div className="inspector-subject">
            <Icon name="client" />
            <span>LCU 接続</span>
          </div>
          <Facts
            rows={[
              ['状態', <Connection lcu={lcu} />],
              [
                '検出方法',
                lcu.settings
                  ? lcu.settings.lockfilePath
                    ? '手動指定'
                    : '自動検出'
                  : '—',
              ],
            ]}
          />
          {lcu.settings?.lockfilePath && (
            <div className="inspector-path">
              <p className="subtle">lockfile のパス</p>
              <bdi translate="no">{lcu.settings.lockfilePath}</bdi>
            </div>
          )}
          <a className="inline-link inspector-link" href="#settings/connection">
            接続設定を開く
          </a>
        </>
      )}
    </aside>
  );
}

export function OverlayLink() {
  return (
    <div className="setting-row">
      <span className="field-label">オーバーレイ</span>
      <a className="inline-link" href="#overlay">
        起動・停止を管理
      </a>
    </div>
  );
}

export function ClientWorkspace({ lcu }: { lcu: Lcu }) {
  const gameflow = gameflowLabel(lcu.snapshot?.gameflow);
  const browser = !isTauri();
  return (
    <div className="client-panes">
      <section aria-labelledby="client-session">
        <div className="section-bar">
          <h2 id="client-session">セッション</h2>
        </div>
        <Facts
          rows={[
            ['クライアント', <Connection lcu={lcu} />],
            ['ゲームフロー', gameflow],
            [
              'セレクト',
              lcu.snapshot?.champSelect ? (
                <a className="inline-link" href="#champ-select">
                  進行中のセレクトを開く
                </a>
              ) : (
                '進行中のセレクトなし'
              ),
            ],
          ]}
        />
        {browser && (
          <p className="inline-note">
            クライアント連携はデスクトップアプリで利用できます。
          </p>
        )}
        {lcu.snapshot?.connection === 'disconnected' && (
          <p className="inline-note">
            League of Legends を起動すると自動で接続します。
          </p>
        )}
        <Feedback
          feedback={
            lcu.feedback?.target === 'connection' ? lcu.feedback : undefined
          }
        />
      </section>
      <section aria-labelledby="client-play">
        <div className="section-bar">
          <h2 id="client-play">ゲーム補助</h2>
        </div>
        <AutoAccept lcu={lcu} />
        <OverlayLink />
      </section>
    </div>
  );
}
