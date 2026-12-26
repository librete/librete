// Verifies that en.json and bg.json have the same keys and that every literal translation
// key used in the source code exists. Run with `npm run check:i18n`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const flatten = (object, prefix = '') =>
  Object.entries(object).flatMap(([key, value]) =>
    typeof value === 'object' ? flatten(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  );

const languages = ['en', 'bg'];
const keys = Object.fromEntries(
  languages.map((lang) => [
    lang,
    new Set(flatten(JSON.parse(readFileSync(`public/i18n/${lang}.json`, 'utf8')))),
  ]),
);

const errors = [];
for (const a of languages) {
  for (const b of languages) {
    for (const key of keys[a])
      if (!keys[b].has(key)) errors.push(`${key}: in ${a}.json but not in ${b}.json`);
  }
}

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

// Literal keys: 'a.b' | translate, translate.instant('a.b'), ui.toast('a.b'), header: 'a.b', ...
const pattern =
  /['"]((?:menu|assistant|common|errors|forms|auth|home|events|notes|tasks|categories|settings|sharing|calendar|search|quickAdd|import|repeat|markdown)\.[a-zA-Z.]+[a-zA-Z])['"]/g;
const used = new Set();
for (const file of files('src/app').filter(
  (f) => /\.(ts|html)$/.test(f) && !f.endsWith('.spec.ts'),
)) {
  for (const match of readFileSync(file, 'utf8').matchAll(pattern)) used.add(match[1]);
}
const prefixes = [...keys.en];
for (const key of used) {
  // Dynamic keys like 'tasks.priorities.' + value are checked as prefixes.
  if (!keys.en.has(key) && !prefixes.some((k) => k.startsWith(`${key}.`)))
    errors.push(`${key}: used in code but missing`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`i18n OK: ${keys.en.size} keys, ${used.size} used literally`);
