import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const projectDir = process.cwd();
const releaseDir = path.join(projectDir, 'release');
const stagingDir = path.join(os.tmpdir(), `ryxmp-build-${Date.now()}`);
const isDirOnly = process.argv.includes('--dir');

function tryRemove(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
    return true;
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
      return false;
    }
    throw err;
  }
}

// 1. Delete all previous release binaries/artifacts from release/
fs.mkdirSync(releaseDir, { recursive: true });
for (const entry of fs.readdirSync(releaseDir)) {
  const full = path.join(releaseDir, entry);
  const removed = tryRemove(full);
  if (!removed) {
    console.warn(`Skipping locked entry in release/: ${entry}`);
  }
}

// 2. Run electron-builder in an isolated temp staging directory (avoids Electron IDE .asar locks)
const builderCli = path.join(projectDir, 'node_modules', 'electron-builder', 'cli.js');
const args = [builderCli, '--win', `--config.directories.output=${stagingDir}`];
if (isDirOnly) args.push('--dir');

try {
  execFileSync(process.execPath, args, {
    cwd: projectDir,
    stdio: 'inherit'
  });

  // 3. Copy fresh release artifacts into release/ (replacing any previous version)
  for (const entry of fs.readdirSync(stagingDir)) {
    if (entry.startsWith('__uninstaller') || entry === '.icon-ico') continue;
    const src = path.join(stagingDir, entry);
    const dst = path.join(releaseDir, entry);
    if (entry === 'win-unpacked') {
      if (fs.existsSync(dst) && !tryRemove(dst)) {
        console.warn('release/win-unpacked is locked by another process; updated standalone .exe installers.');
        continue;
      }
      fs.cpSync(src, dst, { recursive: true });
    } else {
      tryRemove(dst);
      fs.cpSync(src, dst, { recursive: true });
    }
  }
} finally {
  tryRemove(stagingDir);
}
