import { createContext, useContext, useEffect, useState } from 'react';

const origin = 'https://ddragon.leagueoflegends.com';
const cacheKey = 'haru-champions-ja';
const versionPattern = /^\d+\.\d+\.\d+$/;

interface ChampionData {
  id: string;
  name: string;
}

interface Catalog {
  version: string;
  champions: Record<string, ChampionData>;
}

export const ChampionCatalog = createContext<Catalog | undefined>(undefined);
let catalog: Catalog | undefined;
let refresh: Promise<Catalog> | undefined;

function cachedCatalog(): Catalog | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
    if (
      typeof stored?.version === 'string' &&
      versionPattern.test(stored.version) &&
      stored.champions &&
      typeof stored.champions === 'object'
    )
      return stored;
  } catch {
    return undefined;
  }
}

async function fetchJson(path: string, signal: AbortSignal) {
  const response = await fetch(origin + path, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function loadCatalog() {
  const signal = AbortSignal.timeout(8000);
  const [version] = await fetchJson('/api/versions.json', signal);
  if (typeof version !== 'string' || !versionPattern.test(version)) {
    throw new Error('Invalid Data Dragon version');
  }
  if (catalog?.version === version) return catalog;

  const { data } = await fetchJson(
    `/cdn/${version}/data/ja_JP/champion.json`,
    signal,
  );
  const champions = Object.fromEntries(
    Object.values(data as Record<string, ChampionData & { key: string }>).map(
      ({ id, key, name }) => [key, { id, name }],
    ),
  );
  catalog = { version, champions };
  try {
    localStorage.setItem(cacheKey, JSON.stringify(catalog));
  } catch {
    return catalog;
  }
  return catalog;
}

export function useChampionCatalog(enabled: boolean) {
  const [value, setValue] = useState(() => (catalog ??= cachedCatalog()));

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    function update() {
      refresh ??= loadCatalog().catch((error) => {
        refresh = undefined;
        throw error;
      });
      void refresh.then(
        (next) => {
          if (active) setValue(next);
        },
        () => undefined,
      );
    }

    update();
    window.addEventListener('online', update);
    return () => {
      active = false;
      window.removeEventListener('online', update);
    };
  }, [enabled]);

  return value;
}

function Portrait({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span className="champion-portrait" aria-hidden="true" />
  ) : (
    <img
      className="champion-portrait"
      src={src}
      alt=""
      width={22}
      height={22}
      onError={() => setFailed(true)}
    />
  );
}

export function Champion({ id }: { id: number | null }) {
  const data = useContext(ChampionCatalog);
  const champion = id === null ? undefined : data?.champions[id];
  const label = champion?.name ?? (id === null ? '—' : `#${id}`);
  const src = champion
    ? `${origin}/cdn/${data?.version}/img/champion/${encodeURIComponent(champion.id)}.png`
    : undefined;

  return (
    <span className="champion" title={label}>
      {src ? (
        <Portrait key={src} src={src} />
      ) : (
        <span className="champion-portrait" aria-hidden="true" />
      )}
      <span className="champion-name numeric">{label}</span>
    </span>
  );
}
