// Trägt alle App-Dateien und einen Prüfsummen-Stand in sw.js ein. Vor jedem Hochladen ausführen: npm run release
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../haushaltsbuch/', import.meta.url));

function list(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? list(path) : [path];
  });
}

const files = list(root)
  .map((path) => relative(root, path).split(sep).join('/'))
  .filter((path) => path !== 'sw.js' && !path.startsWith('vendor/') && /\.(html|css|js|png|webmanifest)$/.test(path))
  .sort();

const swPath = join(root, 'sw.js');
const template = readFileSync(swPath, 'utf8');
const hash = createHash('sha256').update(template.replace(/^const (VERSION|APP_FILES) = .*$/gm, ''));
for (const file of files) hash.update(file).update(readFileSync(join(root, file)));
const version = hash.digest('hex').slice(0, 12);

writeFileSync(swPath, template
  .replace(/^const VERSION = .*$/m, `const VERSION = '${version}';`)
  .replace(/^const APP_FILES = .*$/m, `const APP_FILES = ${JSON.stringify(files.map((file) => `./${file}`))};`));
console.log(`Stand ${version}, ${files.length} Dateien für offline eingetragen.`);
