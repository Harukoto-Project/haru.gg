import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type LcuConnection = 'disconnected' | 'connecting' | 'connected';

export interface LcuSettings {
  autoAccept: boolean;
  lockfilePath: string | null;
}

interface ChampSelectPlayer {
  cellId: number;
  assignedPosition: string | null;
  pickedChampionId: number | null;
  hoveredChampionId: number | null;
  isPicking?: boolean;
}

export interface ChampSelect {
  localPlayerCellId: number;
  assignedPosition: string | null;
  allies: ChampSelectPlayer[];
  enemies: ChampSelectPlayer[];
  allyBans: number[];
  enemyBans: number[];
  timer: {
    phase: string;
    remainingMs: number;
    endsAtMs: number | null;
    totalMs: number;
    isInfinite: boolean;
  };
}

export interface LcuSnapshot {
  connection: LcuConnection;
  gameflow: string | null;
  champSelect: ChampSelect | null;
}

export function getLcuSnapshot() {
  return invoke<LcuSnapshot>('lcu_snapshot');
}

export function getLcuSettings() {
  return invoke<LcuSettings>('lcu_settings');
}

export function setLcuSettings(settings: LcuSettings) {
  return invoke<void>('set_lcu_settings', { settings });
}

export function listenToLcu(onSnapshot: (snapshot: LcuSnapshot) => void) {
  return listen<LcuSnapshot>(
    'lcu:snapshot',
    ({ payload }) => onSnapshot(payload),
    { target: { kind: 'WebviewWindow', label: 'main' } },
  );
}
