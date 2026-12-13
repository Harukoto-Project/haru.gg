import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';

const { version: base } = JSON.parse(
  readFileSync(
    new URL('../src-tauri/tauri.conf.json', import.meta.url),
    'utf8',
  ),
);
const [mode, target] = process.argv.slice(2);
const metadata = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(base);
if (!metadata || metadata.slice(1).some((part) => Number(part) > 65535)) {
  throw new Error('The base version must be a Windows-compatible X.Y.Z.');
}

let version = base;
if (mode === 'dev') {
  const run = process.env.GITHUB_RUN_NUMBER ?? '';
  if (!/^[1-9]\d*$/.test(run)) {
    throw new Error('GITHUB_RUN_NUMBER must be a positive integer.');
  }
  version = `${base}-dev.${run}`;
} else if (mode !== 'stable' || process.env.GITHUB_REF_NAME !== `v${base}`) {
  throw new Error(`The stable release tag must be v${base}.`);
}

if (target !== 'x86_64-pc-windows-msvc') {
  throw new Error('The release target must be x86_64-pc-windows-msvc.');
}

const signing = Boolean(process.env.TAURI_SIGNING_PRIVATE_KEY?.trim());
const pubkey = process.env.TAURI_UPDATER_PUBKEY?.trim() ?? '';
if (mode === 'stable' && !signing) {
  throw new Error('TAURI_SIGNING_PRIVATE_KEY is required for stable releases.');
}
if (signing && !pubkey) {
  throw new Error('TAURI_UPDATER_PUBKEY is required when signing updates.');
}

const binaries = new URL('../src-tauri/binaries/', import.meta.url);
mkdirSync(binaries, { recursive: true });
copyFileSync(
  new URL(
    `../../../target/${target}/release/haru-gg-overlay.exe`,
    import.meta.url,
  ),
  new URL(`haru-gg-overlay-${target}.exe`, binaries),
);

writeFileSync(
  new URL('../src-tauri/tauri.ci.conf.json', import.meta.url),
  JSON.stringify({
    version,
    bundle: {
      externalBin: ['binaries/haru-gg-overlay'],
      createUpdaterArtifacts: signing,
    },
    plugins: { updater: { pubkey: signing ? pubkey : '' } },
  }),
);
