import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function findBlender() {
  if (process.env.BLENDER_PATH && fs.existsSync(process.env.BLENDER_PATH)) {
    return process.env.BLENDER_PATH;
  }
  const candidates = [
    'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.1\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
    '/Applications/Blender.app/Contents/MacOS/Blender',
    'blender',
  ];
  for (const c of candidates) {
    if (c === 'blender' || fs.existsSync(c)) return c;
  }
  return 'blender';
}

const blender = findBlender();
const root = path.resolve(import.meta.dirname, '..');
const script = path.join(root, 'blender', 'generate_chess_assets.py');
const outDir = path.join(root, 'public', 'models');
const blendPath = path.join(root, 'blender', 'chess_set_template.blend');

console.log(`Running Blender: ${blender}`);
const res = spawnSync(
  blender,
  ['--background', '--python', script, '--', '--output', outDir, '--save-blend', blendPath],
  { stdio: 'inherit' }
);
process.exit(res.status ?? 1);
