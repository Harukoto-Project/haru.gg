import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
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
const manifestName = 'latest.json';
const stagedManifestName = 'latest.next.json';
const backupManifestName = 'latest.previous.json';

if (!dev && !bundle.createUpdaterArtifacts) {
  throw new Error('Stable releases require signed updater artifacts.');
}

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

function listAssets(releaseId) {
  return JSON.parse(
    gh([
      'api',
      '--paginate',
      '--slurp',
      `repos/${repo}/releases/${releaseId}/assets`,
    ]),
  ).flat();
}

function renameAsset(asset, name) {
  gh([
    'api',
    '--method',
    'PATCH',
    `repos/${repo}/releases/assets/${asset.id}`,
    '-f',
    `name=${name}`,
  ]);
}

function deleteAsset(asset) {
  gh([
    'api',
    '--method',
    'DELETE',
    `repos/${repo}/releases/assets/${asset.id}`,
  ]);
}

function publishManifest(releaseId, current, backup) {
  const staged = listAssets(releaseId).find(
    ({ name, state }) => name === stagedManifestName && state === 'uploaded',
  );
  if (!staged) throw new Error('The staged updater manifest is missing.');

  if (backup) deleteAsset(backup);
  if (current) renameAsset(current, backupManifestName);
  try {
    renameAsset(staged, manifestName);
  } catch (error) {
    if (current) {
      try {
        renameAsset(current, manifestName);
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          'The updater manifest could not be published or restored.',
          { cause: restoreError },
        );
      }
    }
    throw error;
  }
  if (current) deleteAsset(current);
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
const uploadDir = new URL('upload/', artifacts);
mkdirSync(uploadDir, { recursive: true });

function uploadPath(name) {
  return fileURLToPath(new URL(name, uploadDir));
}

const releaseInstaller = dev
  ? installer.replace(
      /-setup\.exe$/,
      `-r${process.env.GITHUB_RUN_ATTEMPT ?? '1'}-setup.exe`,
    )
  : installer;
const assets = [uploadPath(releaseInstaller)];
copyFileSync(assetPath(installer), assets[0]);
let manifest;
if (bundle.createUpdaterArtifacts) {
  const signatureFile = `${installer}.sig`;
  const signature = readFileSync(assetPath(signatureFile), 'utf8').trim();
  if (!signature) throw new Error('The updater signature file is empty.');

  manifest = uploadPath(manifestName);
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        version,
        pub_date: new Date().toISOString(),
        platforms: {
          'windows-x86_64': {
            signature,
            url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(releaseInstaller)}`,
          },
        },
      },
      null,
      2,
    ),
  );
  const releaseSignature = uploadPath(`${releaseInstaller}.sig`);
  copyFileSync(assetPath(signatureFile), releaseSignature);
  assets.push(releaseSignature);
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
    const oldAssets = listAssets(id);
    let current = oldAssets.find(({ name }) => name === manifestName);
    let backup = oldAssets.find(({ name }) => name === backupManifestName);
    if (!current && backup) {
      renameAsset(backup, manifestName);
      current = backup;
      backup = undefined;
    }

    gh(['release', 'upload', tag, ...assets]);
    if (manifest) {
      const stagedManifest = uploadPath(stagedManifestName);
      copyFileSync(manifest, stagedManifest);
      gh(['release', 'upload', tag, stagedManifest, '--clobber']);
      publishManifest(id, current, backup);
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
    const oldNames = new Set(oldAssets.map(({ name }) => name));
    const installerPrefix = installer.split(`_${version}_`)[0];
    for (const asset of oldAssets) {
      const isInstaller = asset.name.endsWith('-setup.exe');
      const isSignature = asset.name.endsWith('-setup.exe.sig');
      if (
        asset.name.startsWith(`${installerPrefix}_`) &&
        ((manifest && (isInstaller || isSignature)) ||
          (isInstaller && !oldNames.has(`${asset.name}.sig`)))
      ) {
        deleteAsset(asset);
      }
    }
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
