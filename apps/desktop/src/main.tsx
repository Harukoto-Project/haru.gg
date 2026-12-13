import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createRoot } from 'react-dom/client';
import { CommandPalette, matches, type Command } from './CommandPalette';
import { ChampionCatalog, useChampionCatalog } from './Champions';
import { Draft, DraftPhase, draftPlayers } from './Draft';
import { Icon } from './Icon';
import {
  AutoAccept,
  ClientSettings,
  Connection,
  gameflowLabel,
  useLcu,
} from './LcuPanel';
import { OverlayWorkspace, useOverlay } from './OverlayControls';
import {
  ClientWorkspace,
  Inspector,
  OverlayLink,
  ToolbarButton,
  modifier,
} from './Workbench';
import { PaneDivider, usePaneWidth } from './PaneDivider';
import { UpdatePanel, useUpdater } from './UpdatePanel';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

const views = [
  { id: 'client', label: 'クライアント', icon: 'client', key: '1' },
  { id: 'champ-select', label: 'チャンプセレクト', icon: 'draft', key: '2' },
  { id: 'overlay', label: 'オーバーレイ', icon: 'overlay', key: '4' },
  { id: 'settings', label: '設定', icon: 'settings', key: '3' },
] as const;

const categories = [
  {
    id: 'connection',
    label: 'クライアント接続',
    keywords: 'lockfile パス 自動検出',
  },
  { id: 'play', label: 'ゲーム補助', keywords: 'マッチ 自動承諾 オーバーレイ' },
  {
    id: 'updates',
    label: 'アップデート',
    keywords: '配信 チャンネル バージョン 更新 インストール 再起動',
  },
] as const;

function route() {
  const [view, category] = window.location.hash.slice(1).split('/');
  return {
    view: views.find(({ id }) => view === id) ?? views[0],
    category: categories.find(({ id }) => category === id),
  };
}

function App() {
  const [location, setLocation] = useState(route);
  const [palette, setPalette] = useState(false);
  const [inspector, setInspector] = useState(
    () => !window.matchMedia('(max-width: 680px)').matches,
  );
  const [comfortable, setComfortable] = useState(
    () => window.localStorage.getItem('haru-density') === 'comfortable',
  );
  const [selectedId, setSelectedId] = useState('');
  const [settingsQuery, setSettingsQuery] = useState('');
  const main = useRef<HTMLElement>(null);
  const inspectorButton = useRef<HTMLSpanElement>(null);
  const sidebar = usePaneWidth('haru-sidebar-width', 208, 192, 232);
  const details = usePaneWidth('haru-inspector-width', 208, 188, 240);
  const lcu = useLcu();
  const update = useUpdater();
  const { view, category } = location;
  const inOverlay = view.id === 'overlay';
  const overlay = useOverlay(inOverlay);
  const draft = lcu.snapshot?.champSelect;
  const champions = useChampionCatalog(view.id === 'champ-select' && !!draft);
  const players = draft ? draftPlayers(draft) : [];
  const player =
    players.find(({ id }) => id === selectedId) ??
    players.find(({ local }) => local) ??
    players[0];
  const settings = view.id === 'settings';
  const canInspect = !settings && !inOverlay;
  const showInspector = canInspect && inspector;
  const inDraft = view.id === 'champ-select';
  const gameflow = gameflowLabel(lcu.snapshot?.gameflow);

  useEffect(() => {
    function navigate() {
      setLocation(route());
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  useEffect(() => {
    if (view.id === 'settings' && category) {
      document
        .getElementById(`settings/${category.id}`)
        ?.scrollIntoView({ block: 'nearest' });
    } else if (main.current) {
      main.current.scrollTop = 0;
    }
  }, [view.id, category]);

  const navigate = useCallback((hash: string) => {
    window.location.assign(`#${hash}`);
    window.requestAnimationFrame(() =>
      main.current?.focus({ preventScroll: true }),
    );
  }, []);

  const toggleInspector = useCallback(() => {
    if (!canInspect) return;
    if (inspector && document.activeElement?.closest('#inspector')) {
      inspectorButton.current?.querySelector('button')?.focus();
    }
    setInspector(!inspector);
  }, [inspector, canInspect]);

  function toggleDensity() {
    setComfortable(!comfortable);
    window.localStorage.setItem(
      'haru-density',
      comfortable ? 'compact' : 'comfortable',
    );
  }

  const updateCommand: Command = {
    id: 'update-check',
    label: '更新を確認',
    group: 'アップデート',
    icon: 'refresh',
    disabled: !update.canCheck,
    run: () => void update.check(),
  };
  const inspectorCommand: Command = {
    id: 'inspector',
    label: inspector ? 'インスペクタを隠す' : 'インスペクタを表示',
    group: '表示',
    icon: 'inspector',
    shortcut: `${modifier}I`,
    disabled: !canInspect,
    run: toggleInspector,
  };
  const densityCommand: Command = {
    id: 'density',
    label: comfortable ? '行をコンパクトにする' : '行を広くする',
    group: '表示',
    icon: 'density',
    run: toggleDensity,
  };

  const commands: Command[] = [
    ...views.map((item) => ({
      id: item.id,
      label: `${item.label}を開く`,
      group: '移動',
      icon: item.icon,
      shortcut: `${modifier}${item.key}`,
      run: () => navigate(item.id),
    })),
    {
      id: 'auto-accept',
      label: lcu.settings?.autoAccept ? '自動承諾をオフ' : '自動承諾をオン',
      group: 'ゲーム補助',
      disabled: !lcu.settings || lcu.saving,
      run: () => void lcu.toggleAutoAccept(),
    },
    {
      id: 'overlay-start',
      label: 'オーバーレイを起動',
      group: 'ゲーム補助',
      disabled: overlay.disabled,
      run: () => void overlay.control('start'),
    },
    {
      id: 'overlay-stop',
      label: 'オーバーレイを停止',
      group: 'ゲーム補助',
      disabled: overlay.disabled,
      run: () => void overlay.control('stop'),
    },
    updateCommand,
    ...(['dev', 'stable'] as const).map((channel) => ({
      id: channel,
      label: `配信チャンネルを ${channel === 'dev' ? 'Dev' : 'Stable'} に変更`,
      group: 'アップデート',
      disabled: !update.canChange || update.settings?.channel === channel,
      run: () => void update.changeChannel(channel),
    })),
    ...(update.canInstall
      ? [
          {
            id: 'install',
            label: 'ダウンロードしてインストール',
            group: 'アップデート',
            run: () => void update.applyUpdate(),
          },
        ]
      : []),
    ...(update.status === 'ready'
      ? [
          {
            id: 'restart',
            label: '再起動',
            group: 'アップデート',
            run: () => void update.restart(),
          },
        ]
      : []),
    ...categories.map((item) => ({
      id: `settings-${item.id}`,
      label: `${item.label}の設定を開く`,
      group: '設定',
      icon: 'settings' as const,
      keywords: item.keywords,
      run: () => {
        setSettingsQuery('');
        navigate(`settings/${item.id}`);
      },
    })),
    inspectorCommand,
    densityCommand,
  ];

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const key = event.key.toLowerCase();
      if (palette) return;
      if (key === 'k') {
        event.preventDefault();
        setPalette(true);
        return;
      }
      const destination = views.find((item) => item.key === key);
      if (destination) {
        event.preventDefault();
        navigate(destination.id);
      } else if (key === 'i' && canInspect) {
        event.preventDefault();
        toggleInspector();
      }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [palette, canInspect, navigate, toggleInspector]);

  const visibleCategories = categories.filter((item) =>
    matches(settingsQuery, `${item.label} ${item.keywords}`),
  );
  const updateStatuses: Partial<Record<typeof update.status, string>> = {
    checking: '更新を確認中…',
    installing: `ダウンロード ${update.progressText}`,
    saving: 'チャンネル保存中…',
    ready: '再起動待ち',
    error: '更新エラー',
  };
  const updateStatus = updateStatuses[update.status];
  const shellStyle = {
    '--sidebar-width': `${sidebar.width}px`,
    '--inspector-width': `${details.width}px`,
  } as CSSProperties;

  return (
    <ChampionCatalog.Provider value={champions}>
      <div
        className="app-shell"
        data-density={comfortable ? 'comfortable' : 'compact'}
        style={shellStyle}
      >
        <a
          className="skip-link"
          href="#main-content"
          onClick={(event) => {
            event.preventDefault();
            main.current?.focus();
          }}
        >
          メインコンテンツへ
        </a>
        <header className="app-header">
          <div className="app-identity" translate="no">
            <strong>Haru.GG</strong>
            {update.version && (
              <span
                className="app-version numeric"
                title={`v${update.version}`}
              >
                v{update.version}
              </span>
            )}
          </div>
          <button
            type="button"
            className="palette-trigger"
            aria-haspopup="dialog"
            onClick={() => setPalette(true)}
          >
            <Icon name="search" />
            <span>検索・コマンド</span>
            <kbd>{modifier}K</kbd>
          </button>
          <div className="toolbar-tools" role="group" aria-label="ツールバー">
            {update.status === 'available' && (
              <a
                className="status-update header-update"
                href="#settings/updates"
                onClick={() => setSettingsQuery('')}
                title={update.statusText}
              >
                <span
                  className="status-dot"
                  data-connected="true"
                  aria-hidden="true"
                />
                <span role="status">更新あり</span>
              </a>
            )}
            <ToolbarButton
              icon="refresh"
              label={updateCommand.label}
              execute={updateCommand.run}
              disabled={updateCommand.disabled}
            />
            <ToolbarButton
              icon="density"
              label={densityCommand.label}
              execute={densityCommand.run}
              pressed={comfortable}
            />
            <span ref={inspectorButton}>
              <ToolbarButton
                icon="inspector"
                label={inspectorCommand.label}
                shortcut={inspectorCommand.shortcut}
                execute={inspectorCommand.run}
                disabled={!canInspect}
                pressed={showInspector}
              />
            </span>
          </div>
        </header>
        <nav className="view-nav" aria-label="ビュー">
          {views.map(({ id, label, icon, key }) => (
            <a
              key={id}
              className="view-link"
              href={`#${id}`}
              title={`${label} (${modifier}${key})`}
              aria-current={view.id === id ? 'page' : undefined}
            >
              <Icon name={icon} />
              <span>{label}</span>
            </a>
          ))}
        </nav>
        <div
          className="workbench"
          data-inspector={showInspector}
          data-settings={settings}
        >
          {settings && (
            <>
              <aside className="sidebar" id="sidebar">
                <nav className="category-nav" aria-label="設定カテゴリ">
                  <p className="nav-caption">設定カテゴリ</p>
                  <input
                    type="search"
                    className="settings-search"
                    name="settings-search"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="設定を絞り込む"
                    placeholder="設定を絞り込む…"
                    value={settingsQuery}
                    onChange={(event) => setSettingsQuery(event.target.value)}
                  />
                  {visibleCategories.map((item) => (
                    <a
                      key={item.id}
                      className="nav-item"
                      href={`#settings/${item.id}`}
                      aria-current={
                        item === (category ?? visibleCategories[0])
                          ? 'location'
                          : undefined
                      }
                      onClick={() => {
                        if (item === category)
                          document
                            .getElementById(`settings/${item.id}`)
                            ?.scrollIntoView({ block: 'nearest' });
                      }}
                    >
                      {item.label}
                    </a>
                  ))}
                </nav>
              </aside>
              <PaneDivider
                pane={sidebar}
                id="sidebar"
                label="設定カテゴリの幅"
              />
            </>
          )}
          <main id="main-content" ref={main} tabIndex={-1}>
            <header className="pane-header">
              <h1>{view.label}</h1>
              {inDraft && draft && <DraftPhase draft={draft} />}
              {view.id === 'client' && (
                <span className="subtle" translate="no">
                  League of Legends
                </span>
              )}
            </header>
            {view.id === 'client' && <ClientWorkspace lcu={lcu} />}
            {inOverlay && <OverlayWorkspace overlay={overlay} />}
            {inDraft &&
              (draft ? (
                <Draft
                  draft={draft}
                  selected={player}
                  select={setSelectedId}
                  inspect={(id) => {
                    setSelectedId(id);
                    setInspector(true);
                  }}
                />
              ) : (
                <div className="draft-empty">
                  <p>進行中のチャンプセレクトはありません。</p>
                  <p className="subtle">
                    セレクトが始まると、プレイヤーとバンが表示されます。
                  </p>
                </div>
              ))}
            {settings && (
              <>
                {!visibleCategories.length && (
                  <p className="empty-row" role="status">
                    一致する設定はありません。
                  </p>
                )}
                {visibleCategories.map((item) => (
                  <section
                    id={`settings/${item.id}`}
                    key={item.id}
                    className="settings-section"
                    aria-labelledby={`settings-${item.id}-heading`}
                  >
                    <div className="section-bar">
                      <h2 id={`settings-${item.id}-heading`}>{item.label}</h2>
                    </div>
                    {item.id === 'connection' && <ClientSettings lcu={lcu} />}
                    {item.id === 'play' && (
                      <>
                        <AutoAccept lcu={lcu} />
                        <OverlayLink />
                      </>
                    )}
                    {item.id === 'updates' && <UpdatePanel update={update} />}
                  </section>
                ))}
                {!settingsQuery.trim() && (
                  <p className="data-attribution">
                    Haru.GG は Riot Games の承認を受けておらず、Riot Games
                    やその関連作品の制作・運営に携わる関係者の見解を反映するものではありません。Riot
                    Games および関連作品は Riot Games, Inc.
                    の商標または登録商標です。
                  </p>
                )}
              </>
            )}
          </main>
          {showInspector && (
            <>
              <PaneDivider
                pane={details}
                id="inspector"
                label="インスペクタの幅"
                reversed
              />
              <Inspector
                lcu={lcu}
                player={inDraft ? player : undefined}
                close={toggleInspector}
              />
            </>
          )}
        </div>
        <footer className="statusbar" aria-label="アプリの状態">
          <div className="status-left" role="status">
            <span className="status-lcu">
              <span>LCU</span>
              <Connection lcu={lcu} />
            </span>
            <span className="status-phase" title={gameflow}>
              {gameflow}
            </span>
            <span>
              自動承諾{' '}
              {lcu.settings ? (lcu.settings.autoAccept ? 'オン' : 'オフ') : '—'}
            </span>
          </div>
          {!inOverlay && (
            <span
              className="status-feedback"
              title={overlay.error || overlay.message}
              role="status"
            >
              {overlay.error || overlay.message}
            </span>
          )}
          <div className="status-right">
            {updateStatus && (
              <a
                className="status-update"
                href="#settings/updates"
                onClick={() => setSettingsQuery('')}
                title={update.error || update.statusText}
              >
                <span role="status">{updateStatus}</span>
              </a>
            )}
            <span translate="no">
              {update.version ? `v${update.version}` : '—'}
            </span>
            <span translate="no">
              {update.settings?.channel === 'stable'
                ? 'Stable'
                : update.settings?.channel === 'dev'
                  ? 'Dev'
                  : '—'}
            </span>
          </div>
        </footer>
        {palette && (
          <CommandPalette commands={commands} close={() => setPalette(false)} />
        )}
      </div>
    </ChampionCatalog.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
