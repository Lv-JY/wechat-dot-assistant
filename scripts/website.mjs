import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Export only the static page and the project's fictional demo media.
// Never walk a workspace that can also contain local app builds and test data.
const root = fileURLToPath(new URL('../', import.meta.url));
export function exportWebsite(parent = join(root, '.build')) {
  mkdirSync(parent, { recursive: true });
  const output = mkdtempSync(join(parent, 'website-'));
  mkdirSync(join(output, 'assets'));
  for (const f of ['index.html', 'main.js']) {
    const contents = readFileSync(join(root, 'website', f), 'utf8');
    writeFileSync(join(output, f), contents.replaceAll('../docs/media/', 'assets/'));
  }
  for (const f of ['style.css', 'assets/logo.svg', 'assets/tide.svg']) {
    copyFileSync(join(root, 'website', f), join(output, f));
  }
  for (const f of [
    'demo-zh.gif',
    'panel.png',
    'permissions.png',
    'settings.png',
    'share.jpg',
    'shishi-video.jpg',
  ]) {
    copyFileSync(join(root, 'docs', 'media', f), join(output, 'assets', f));
  }
  return output;
}

if (import.meta.main) console.log(exportWebsite());
