// Validates the Arabic WordInfo lookup tables (WordInfo/*.txt) used by the language worker.
//
// RimWorld reads these tables at language load (Verse.LanguageWordInfo.RegisterLut):
//   * every line must be `key; value` (or `key; value; masculine; feminine`) - a line without ';' is logged
//     as an error by the game and skipped,
//   * empty fields are dropped by the game's parser, so `a;;b` would silently shift the form indices,
//   * keys are label strings, so a typo means the plural is simply never found.
//
// This script checks the format, duplicates, and that every key really is a `.label` value (or a
// `.chargeNoun` value, which the game pluralizes through {CHARGENOUN_plural}) somewhere in the same pack,
// so a renamed or misspelled word cannot silently disable a plural.
//
// Run: npm run check:wordinfo   (or npx ts-node Scripts/check-wordinfo.ts)

import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'Data');

interface Issue {
  level: 'ERROR' | 'WARN';
  file: string;
  message: string;
}

function getAllFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...getAllFiles(fullPath));
    else results.push(fullPath);
  }
  return results;
}

const rel = (p: string) => path.relative(ROOT, p).replace(/\\/g, '/');
const isWordInfoTable = (file: string) => /(^|[\\/])WordInfo[\\/][^\\/]+\.txt$/i.test(file);

/**
 * Every `*.label` and `*.chargeNoun` text from the DefInjected files of one pack, i.e. the values a table key must
 * match. chargeNoun is included because Keyed/Grammar strings pluralize it with {CHARGENOUN_plural}.
 */
function labelValues(packDir: string): Set<string> {
  const values = new Set<string>();
  const defInjected = path.join(packDir, 'Languages', 'Arabic', 'DefInjected');
  for (const file of getAllFiles(defInjected)) {
    if (path.extname(file).toLowerCase() !== '.xml') continue;
    const xml = fs.readFileSync(file, 'utf-8');
    const labelRegex = /<([A-Za-z0-9_.]+\.(?:label|chargeNoun))>([^<]*)<\/\1>/g;
    let match: RegExpExecArray | null;
    while ((match = labelRegex.exec(xml)) !== null) {
      const value = match[2].trim();
      if (value) values.add(value);
    }
  }
  return values;
}

const issues: Issue[] = [];
const packs = fs.existsSync(DATA_DIR)
  ? fs.readdirSync(DATA_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  : ['Core'];

const tables = getAllFiles(DATA_DIR).filter(isWordInfoTable);
if (tables.length === 0) {
  console.log('No WordInfo tables found - nothing to check.');
  process.exit(0);
}

console.log(`Checking ${tables.length} WordInfo table file(s)...\n`);

for (const pack of packs) {
  const packDir = path.join(DATA_DIR, pack);
  if (!fs.existsSync(packDir)) continue;

  const packTables = tables.filter((f) => f.startsWith(packDir + path.sep));
  if (packTables.length === 0) continue;

  const labels = labelValues(packDir);

  for (const file of packTables) {
    const content = fs.readFileSync(file, 'utf-8');
    const seen = new Map<string, number>();

    content.split(/\r?\n/).forEach((rawLine, index) => {
      const lineNo = index + 1;
      const line = rawLine.trim();
      if (!line) return;

      if (line.startsWith('//')) {
        // The game's table parser reports comment lines as broken lines, so they must not ship.
        issues.push({
          level: 'ERROR',
          file: rel(file),
          message: `line ${lineNo}: comment lines are not allowed in a WordInfo table (the game logs them as parse errors)`,
        });
        return;
      }

      if (!line.includes(';')) {
        issues.push({ level: 'ERROR', file: rel(file), message: `line ${lineNo}: missing ';' (expected "key; value")` });
        return;
      }

      const fields = line.split(';').map((f) => f.trim());
      if (fields.some((f) => f.length === 0)) {
        issues.push({
          level: 'ERROR',
          file: rel(file),
          message: `line ${lineNo}: empty field - the game drops empty fields, which shifts the form indices`,
        });
        return;
      }
      if (fields.length > 4) {
        issues.push({
          level: 'WARN',
          file: rel(file),
          message: `line ${lineNo}: ${fields.length} fields - the worker reads at most "key; common; masculine; feminine"`,
        });
      }

      const key = fields[0];
      if (seen.has(key)) {
        issues.push({
          level: 'WARN',
          file: rel(file),
          message: `line ${lineNo}: duplicate key "${key}" (first seen on line ${seen.get(key)}) - the first line wins`,
        });
      } else {
        seen.set(key, lineNo);
      }

      if (labels.size > 0 && !labels.has(key)) {
        issues.push({
          level: 'WARN',
          file: rel(file),
          message: `line ${lineNo}: key "${key}" is not a .label or .chargeNoun value in ${pack}/Languages/Arabic/DefInjected - the lookup will never match`,
        });
      }
    });
  }
}

// The tables are only used when the language actually declares the worker, so check that link too.
const languageInfo = path.join(DATA_DIR, 'Core', 'Languages', 'Arabic', 'LanguageInfo.xml');
if (fs.existsSync(languageInfo)) {
  const xml = fs.readFileSync(languageInfo, 'utf-8');
  if (!/<languageWorkerClass>\s*LanguageWorker_Arabic\s*<\/languageWorkerClass>/.test(xml)) {
    issues.push({
      level: 'WARN',
      file: rel(languageInfo),
      message: 'no <languageWorkerClass>LanguageWorker_Arabic</languageWorkerClass> - the tables would never be read',
    });
  }
}
for (const version of ['1.6', '1.7']) {
  const dll = path.join(ROOT, 'Mods', 'ArabicSupport', version, 'Assemblies', 'ArabicLanguageWorker.dll');
  if (!fs.existsSync(dll)) {
    issues.push({ level: 'WARN', file: rel(dll), message: 'worker assembly not built - run "dotnet build -c Release" in LanguageWorker_Arabic/' });
  }
}

const errors = issues.filter((i) => i.level === 'ERROR');
const warnings = issues.filter((i) => i.level === 'WARN');

for (const issue of issues) {
  console.log(`  [${issue.level}] ${issue.file}: ${issue.message}`);
}

if (errors.length > 0) {
  console.log(`\n❌ ${errors.length} error(s), ${warnings.length} warning(s).`);
  process.exit(1);
}
console.log(`\n✅ WordInfo tables are valid${warnings.length > 0 ? ` (${warnings.length} warning(s))` : ''}.`);
