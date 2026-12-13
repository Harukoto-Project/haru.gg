import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import appIcon from '../src-tauri/icons/icon.png?no-inline';
import { ClientStatus, ClientSettings, AutoAccept, useLcu } from './LcuPanel';
import { OverlayControls } from './OverlayControls';
import { UpdatePanel } from './UpdatePanel';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

const pages = [
  { id: 'client', label: 'クライアント' },
  { id: 'settings', label: '設定' },
] as const;

function currentPage() {
  return (
    pages.find(({ id }) => window.location.hash === `#${id}`)?.id ?? 'client'
  );
}

function App() {
  const [page, setPage] = useState(currentPage);
  const [version, setVersion] = useState('');
  const main = useRef<HTMLElement>(null);
  const lcu = useLcu();

  useEffect(() => {
    function navigate() {
      setPage(currentPage());
      window.scrollTo(0, 0);
    }

    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  return (
    <div className="app-shell">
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
      <aside className="sidebar">
        <div className="brand" translate="no">
          <img src={appIcon} alt="" width="32" height="32" />
          Haru.GG
        </div>
        <nav aria-label="メインメニュー">
          {pages.map(({ id, label }) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={page === id ? 'page' : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        {version && (
          <bdi className="sidebar-version numeric" translate="no">
            v{version}
          </bdi>
        )}
      </aside>
      <main id="main-content" tabIndex={-1} ref={main}>
        <div className="view" hidden={page !== 'client'}>
          <header className="view-header">
            <h1>クライアント</h1>
            <p className="supporting" translate="no">
              League of Legends
            </p>
          </header>
          {!isTauri() && (
            <p className="notice" data-tone="info">
              ブラウザーで表示しています。クライアント連携や設定の変更はデスクトップアプリで行えます。
            </p>
          )}
          <ClientStatus
            snapshot={lcu.snapshot}
            unavailable={lcu.initializationFailed}
          />
          <section aria-labelledby="assistance-heading">
            <h2 id="assistance-heading">プレイ補助</h2>
            <div className="panel divided">
              <AutoAccept lcu={lcu} />
              <OverlayControls />
            </div>
          </section>
        </div>
        <div className="view" hidden={page !== 'settings'}>
          <header className="view-header">
            <h1>設定</h1>
          </header>
          <ClientSettings lcu={lcu} />
          <UpdatePanel version={version} onVersion={setVersion} />
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
