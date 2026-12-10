import fs from 'node:fs';
import path from 'node:path';

const releaseDir = path.resolve(process.cwd(), 'release');

if (fs.existsSync(releaseDir)) {
  for (const entry of fs.readdirSync(releaseDir)) {
    const target = path.join(releaseDir, entry);
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
        console.warn(`Skipping locked entry in release/: ${entry}`);
      } else {
        throw err;
      }
    }
  }
  console.log('Cleaned previous release artifacts in release/');
}
