import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const [mode, target] = process.argv.slice(2);
const { version, bundle } = JSON.parse(
  readFileSync(
    new URL('../src-tauri/tauri.ci.conf.json', import.meta.url),
    'utf8',
  ),
);
const repo = process.env.GITHUB_REPOSITORY;
const sha = process.env.GITHUB_SHA;
const dev = mode === 'dev';
const tag = dev ? 'dev' : `v${version}`;

function gh(args, { allowMissing = false } = {}) {
  const result = spawnSync('gh', args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status === 0) return result.stdout;
  if (allowMissing && result.stderr.includes('HTTP 404')) return null;
  throw new Error(
    result.stderr.trim() || `gh exited with status ${result.status}`,
  );
}

function assetPath(name) {
  return fileURLToPath(new URL(name, artifacts));
}

if (dev) {
  const main = JSON.parse(gh(['api', `repos/${repo}/git/ref/heads/main`]));
  if (main.object.sha !== sha) {
    process.stdout.write(
      'A newer main commit is available. Skipping this release.\n',
    );
    process.exit(0);
  }
}

const artifacts = new URL(
  `../../../target/${target}/release/bundle/nsis/`,
  import.meta.url,
);
const installers = readdirSync(artifacts).filter((file) =>
  file.endsWith('-setup.exe'),
);
if (installers.length !== 1) {
  throw new Error('Expected exactly one NSIS setup executable.');
}
const [installer] = installers;
const assets = [assetPath(installer)];
let manifest;
if (bundle.createUpdaterArtifacts) {
  const signatureFile = `${installer}.sig`;
  const signature = readFileSync(assetPath(signatureFile), 'utf8').trim();
  if (!signature) throw new Error('The updater signature file is empty.');

  manifest = assetPath('latest.json');
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        version,
        pub_date: new Date().toISOString(),
        platforms: {
          'windows-x86_64': {
            signature,
            url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(installer)}`,
          },
        },
      },
      null,
      2,
    ),
  );
  assets.push(assetPath(signatureFile));
}

const title = dev ? `Haru.GG Dev ${version}` : `Haru.GG ${version}`;
const notes = `Haru.GG ${version} (${sha})`;
if (dev) {
  const tagRef = `repos/${repo}/git/refs/tags/dev`;
  if (
    gh(['api', `repos/${repo}/git/ref/tags/dev`], { allowMissing: true }) ===
    null
  ) {
    gh([
      'api',
      '--method',
      'POST',
      `repos/${repo}/git/refs`,
      '-f',
      'ref=refs/tags/dev',
      '-f',
      `sha=${sha}`,
    ]);
  } else {
    gh([
      'api',
      '--method',
      'PATCH',
      tagRef,
      '-f',
      `sha=${sha}`,
      '-F',
      'force=true',
    ]);
  }

  const release = gh(['api', `repos/${repo}/releases/tags/dev`], {
    allowMissing: true,
  });
  if (release !== null) {
    const { id } = JSON.parse(release);
    const oldAssets = JSON.parse(
      gh([
        'api',
        '--paginate',
        '--slurp',
        `repos/${repo}/releases/${id}/assets`,
      ]),
    ).flat();
    oldAssets.sort(
      (a, b) =>
        Number(b.name === 'latest.json') - Number(a.name === 'latest.json'),
    );
    for (const { id: assetId } of oldAssets) {
      gh([
        'api',
        '--method',
        'DELETE',
        `repos/${repo}/releases/assets/${assetId}`,
      ]);
    }
    gh([
      'release',
      'edit',
      tag,
      '--title',
      title,
      '--notes',
      notes,
      '--prerelease',
      '--latest=false',
    ]);
    gh(['release', 'upload', tag, ...assets]);
    if (manifest) gh(['release', 'upload', tag, manifest]);
    process.exit(0);
  }
}

gh([
  'release',
  'create',
  tag,
  ...assets,
  ...(manifest ? [manifest] : []),
  '--verify-tag',
  '--title',
  title,
  '--notes',
  notes,
  ...(dev ? ['--prerelease', '--latest=false'] : ['--latest']),
]);
