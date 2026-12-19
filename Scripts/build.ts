// Builds the outputs of this repo (zipped by the workflow):
//   dist/ArabicSupport  -> dist/ArabicSupport.zip   the ready-to-play mods
//   dist/Data           -> dist/Data.zip            the repo's packs (Core, Royalty, ...) with the SAME reshaping + bidi-js, under Data/
//
//   dist/Data/<Core|Royalty|...>/Languages/Arabic/       one file for one file of the repo's pack folders (<pack>/Keyed/x.xml ->
//                                                        Data/<pack>/Languages/Arabic/Keyed/x.xml, nothing merged), reshaped +
//                                                        bidi-js exactly like the merged Languages/Arabic below. Extracting
//                                                        Data.zip into the RimWorld folder merges it into RimWorld/Data, where
//                                                        the game keeps its official translations.
//
//   dist/ArabicSupport/Mods/ArabicSupport/               the ArabicSupport mod (Mods/ArabicSupport of the repo)
//     About/About.xml                                    reshaped + bidi-js (the Arabic text of the mod's name / description)
//     Languages/Arabic/                                  the repo's pack folders (Core + every DLC) merged into ONE language
//                                                        folder, reshaped + bidi-js. RimWorld only loads translations from a
//                                                        mod's Languages/ folder, so it can not stay in pack folders.
//   dist/ArabicSupport/Mods/<other mod>/                 every other mod of Mods/ (for example Arabic AutoTranslation):
//     About/About.xml                                    reshaped + bidi-js
//     Languages/<Arabic folder>/                         reshaped + bidi-js (any depth: 1.6/Languages, Common/Languages, ...)
//                                                        everything else in the mod is copied untouched
//
// Two different kinds of translation files, never mixed up:
//   1. <repo>/<pack>/          Core + DLC translation packs (source of truth): one folder per pack
//                              (Core, Royalty, ...) in the repo root, NOT in any mod; the pack folder is the language folder
//                              itself (Core/Keyed, Core/LanguageInfo.xml, ...), like RimWorld-ru. See packs.ts.
//   2. <mod>/Languages/Arabic  translations of one mod of Mods/ (found by scanning the mod).
//
// The only transformations are Arabic reshaping and bidi-js (see process.ts). Files without Arabic letters are not touched.
//
// The Arabic language worker assembly (LanguageWorker_Arabic/) is NOT compiled here: it is built by
// Scripts/build-worker.ts, which npm's "prebuild" runs before this script.

import * as fs from 'fs';
import * as path from 'path';
import { processXml, processText, processWordInfoText, isWordInfoFile, hasRtl, definesNameRules } from './process';
import { collectArabicKeywords } from './keywords';
import { findPacks, LANGUAGE_FOLDER } from './packs';

const NAME = 'ArabicSupport';

const ROOT = path.resolve(__dirname, '..');
const PACKS_DIR = ROOT;                     // Core + DLC translation packs: one folder per pack in the repo root (see packs.ts)
const MODS_DIR = path.join(ROOT, 'Mods');   // ArabicSupport (packaging target) + the other mods
const OUT_DIR = path.join(ROOT, 'dist', NAME);        // zip root
const OUT_MODS_DIR = path.join(OUT_DIR, 'Mods');      // extract into the RimWorld folder: merges with RimWorld/Mods
const OUT_DATA_DIR = path.join(ROOT, 'dist', 'Data'); // zip root of Data.zip: extract into the RimWorld folder: merges with RimWorld/Data

const failures: string[] = [];

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------

function getAllFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

function copyDir(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function subDirs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
}

const rel = (p: string) => path.relative(ROOT, p).replace(/\\/g, '/');

// ---------------------------------------------------------------------------
// Reshaping + bidi-js for one translation file (.xml / .txt)
// ---------------------------------------------------------------------------

/**
 * Returns the processed content of a file, or null when it needs nothing (not .xml/.txt, or no Arabic letters).
 * `arabicKeywords` (the rule keywords of the packs that expand into Arabic, see keywords.ts) lets process.ts also put
 * generated names such as "[SylE][place_end]" into the right order.
 */
function processFile(file: string, arabicKeywords?: ReadonlySet<string>): string | null {
  const ext = path.extname(file).toLowerCase();
  if (ext !== '.xml' && ext !== '.txt') return null;
  const content = fs.readFileSync(file, 'utf-8');
  // A file of nothing but name rules ('[SylE][place_end]') has no Arabic letter either, and still needs its order fixed.
  if (!hasRtl(content) && !(ext === '.xml' && arabicKeywords !== undefined && definesNameRules(content, arabicKeywords))) {
    return null;
  }
  try {
    if (ext === '.xml') return processXml(content, arabicKeywords);
    // WordInfo tables are `key; value` lines: shaping the whole line would swap key and value.
    return isWordInfoFile(file) ? processWordInfoText(content) : processText(content);
  } catch (err: any) {
    failures.push(`${rel(file)}: ${err?.message ?? err}`);
    console.error(`  [ERROR] ${rel(file)}: ${err?.message ?? err}`);
    return null;
  }
}

/** In place: every .xml / .txt under a folder. Returns how many files were changed. */
function processFolder(dir: string): number {
  let count = 0;
  for (const file of getAllFiles(dir)) {
    const result = processFile(file);
    if (result !== null) {
      fs.writeFileSync(file, result, 'utf-8');
      count++;
    }
  }
  return count;
}

/** In place: <mod>/About/About.xml (name, description, ...), only when it has Arabic text. */
function processAbout(modDir: string): boolean {
  const file = path.join(modDir, 'About', 'About.xml');
  if (!fs.existsSync(file)) return false;
  const result = processFile(file);
  if (result === null) return false;
  fs.writeFileSync(file, result, 'utf-8');
  return true;
}

// ---------------------------------------------------------------------------
// 1) The ArabicSupport mod = packaging target only
// ---------------------------------------------------------------------------

function copyShell(): string {
  const src = path.join(MODS_DIR, NAME);
  if (!fs.existsSync(path.join(src, 'About', 'About.xml'))) {
    throw new Error(
      `The ${NAME} mod was not found at ${rel(src)} (About/About.xml is missing). ` +
      `Put the ready-to-ship ${NAME} mod folder there (About/, Assemblies, Fonts, ...).`
    );
  }
  const dest = path.join(OUT_MODS_DIR, NAME);
  copyDir(src, dest);
  const about = processAbout(dest);
  console.log(`  [MOD] ${rel(src)} -> ${rel(dest)} (copied as it is${about ? ', About.xml reshaped + bidi-js' : ''})`);
  return dest;
}

// ---------------------------------------------------------------------------
// 2) The repo's packs (Core + DLCs) -> <ArabicSupport mod>/Languages/<language>, merged
// ---------------------------------------------------------------------------

// The packs all use the same relative paths (Keyed/Alerts.xml exists in Core and in every DLC), so a plain
// copy would overwrite files. What happens when a path already exists in the merged language folder:
//   - Keyed/ and DefInjected/ .xml: the file name does not matter to RimWorld, so the file gets the pack name as prefix
//   - .txt (WordInfo/, Strings/): word lists, one entry per line, so the lines are appended
//   - anything else (LanguageInfo.xml, LangIcon.png): the first one (Core) stays
function mergeFile(content: string | Buffer, langDir: string, pack: string, relPath: string) {
  let target = path.join(langDir, relPath);
  if (fs.existsSync(target)) {
    const ext = path.extname(relPath).toLowerCase();
    const top = relPath.split(path.sep)[0];
    if (ext === '.xml' && (top === 'Keyed' || top === 'DefInjected')) {
      const dir = path.dirname(target);
      const base = path.basename(target);
      target = path.join(dir, `${pack}_${base}`);
      for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${pack}${i}_${base}`);
    } else if (ext === '.txt') {
      const existing = fs.readFileSync(target, 'utf-8');
      fs.writeFileSync(target, existing + (existing.endsWith('\n') ? '' : '\n') + content, 'utf-8');
      return;
    } else {
      return;
    }
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function buildData(modDir: string) {
  const packs = findPacks(PACKS_DIR);   // Core first, then the DLCs in alphabetical order
  if (!packs.includes('Core')) throw new Error('The Core translation pack (the Core/ folder with Keyed/ and DefInjected/) is missing from the repo root.');
  console.log(`  [DATA] packs: ${packs.join(', ')}`);

  // Rule keywords of ALL packs: a keyword of Core is used by the rules of every DLC, and the other way round.
  const arabicKeywords = collectArabicKeywords(PACKS_DIR);
  console.log(`  [DATA] ${arabicKeywords.size} rule keyword(s) expand into Arabic text`);

  let total = 0;
  const destLangDir = path.join(modDir, 'Languages', LANGUAGE_FOLDER);   // every pack is merged into this ONE folder
  for (const pack of packs) {
    // the pack folder IS the language folder of the pack (Core/Keyed, Core/DefInjected, ...), like in the other translation repos
    const srcLangDir = path.join(PACKS_DIR, pack);
    // Data.zip: the game's layout, Data/<pack>/Languages/<language>/
    const dataLangDir = path.join(OUT_DATA_DIR, pack, 'Languages', LANGUAGE_FOLDER);
    let count = 0;
    for (const file of getAllFiles(srcLangDir)) {
      // processed ONCE: the same text goes into the merged ArabicSupport language folder and into Data.zip
      const processed = processFile(file, arabicKeywords);
      const content = processed !== null ? processed : fs.readFileSync(file);
      const relPath = path.relative(srcLangDir, file);
      mergeFile(content, destLangDir, pack, relPath);
      // Data.zip: one file for one file of the pack folder, never merged
      const dataTarget = path.join(dataLangDir, relPath);
      fs.mkdirSync(path.dirname(dataTarget), { recursive: true });
      fs.writeFileSync(dataTarget, content);
      count++;
      if (processed !== null) total++;
    }
    console.log(`  [DATA] ${rel(srcLangDir)} -> ${rel(destLangDir)} (merged) + ${rel(dataLangDir)} (Data.zip): ${count} file(s)`);
  }
  console.log(`  [DATA] ${total} file(s) reshaped + bidi-js, merged into ${rel(path.join(modDir, 'Languages'))} and copied 1:1 into ${rel(OUT_DATA_DIR)}`);
}

// ---------------------------------------------------------------------------
// Worker assembly check: the Arabic language worker must ship with its DLL
// ---------------------------------------------------------------------------

// Arabic declares <languageWorkerClass>LanguageWorker_Arabic</languageWorkerClass>. Unlike LanguageWorker_Russian or
// LanguageWorker_English, that class is not compiled into the game: it lives in ArabicLanguageWorker.dll, built from
// LanguageWorker_Arabic/ and shipped inside this same mod folder. If Mods/ArabicSupport is replaced with a fresh copy
// of the ArabicSupport mod, that DLL disappears while LanguageInfo.xml still points at the class, and the language
// would fail to load in game. This check stops the build instead of shipping that zip.
const WORKER_PROJECT = path.join(ROOT, 'LanguageWorker_Arabic');

// A short class name does not say which assembly it comes from, so this repo's own worker project is the source of
// truth: the LanguageWorker classes its .cs files define, and the DLL its csproj compiles them into.
function ownWorker(): { classes: Set<string>; dll: string } | null {
  if (!fs.existsSync(WORKER_PROJECT)) return null;
  const files = fs.readdirSync(WORKER_PROJECT);

  const classes = new Set<string>();
  for (const file of files.filter((f) => f.endsWith('.cs'))) {
    const source = fs.readFileSync(path.join(WORKER_PROJECT, file), 'utf-8');
    for (const match of source.matchAll(/\bclass\s+(\w+)\s*:\s*(?:[\w.]+\.)?LanguageWorker\b/g)) classes.add(match[1]);
  }

  let assembly = 'ArabicLanguageWorker';
  const csproj = files.find((f) => f.endsWith('.csproj'));
  if (csproj) {
    const match = fs.readFileSync(path.join(WORKER_PROJECT, csproj), 'utf-8').match(/<AssemblyName>\s*([^<\s]+)\s*<\/AssemblyName>/);
    if (match) assembly = match[1];
  }
  return { classes, dll: `${assembly}.dll` };
}

function verifyLanguageWorker(modDir: string) {
  const languagesDir = path.join(modDir, 'Languages');
  if (!fs.existsSync(languagesDir)) return;

  const declared = new Set<string>();
  for (const language of subDirs(languagesDir)) {
    const file = path.join(languagesDir, language, 'LanguageInfo.xml');
    if (!fs.existsSync(file)) continue;
    const match = fs.readFileSync(file, 'utf-8').match(/<languageWorkerClass>\s*([^<\s]+)\s*<\/languageWorkerClass>/);
    if (match) declared.add(match[1]);
  }

  // Workers compiled into the game (LanguageWorker_Russian, LanguageWorker_English, ...) need no assembly here;
  // only a class defined by this repo's own worker project has to ship as a DLL.
  const own = ownWorker();
  if (!own) return;
  const fromModAssembly = [...declared].filter((typeName) => own.classes.has(typeName.split('.').pop()));
  if (fromModAssembly.length === 0) return;

  // Every version folder the mod ships gets its own Assemblies folder, and RimWorld loads only the active one.
  const versionDirs = subDirs(modDir).filter((dir) => /^\d+\.\d+$/.test(dir));
  const assemblyDirs = versionDirs.length > 0
    ? versionDirs.map((dir) => ({ label: dir, dir: path.join(modDir, dir, 'Assemblies') }))
    : [{ label: '.', dir: path.join(modDir, 'Assemblies') }];

  for (const typeName of fromModAssembly) {
    const dllName = own.dll;
    const missing = assemblyDirs.filter(({ dir }) => !fs.existsSync(path.join(dir, dllName)));

    if (missing.length === 0) {
      console.log(`  [WORKER] ${typeName} -> ${dllName} present in ${assemblyDirs.map((a) => a.label).join(', ')}`);
      continue;
    }

    const missingPaths = missing.map(({ label, dir }) => rel(path.join(dir, dllName))).join(', ');
    throw new Error(
      `The Arabic language declares the language worker ${typeName}, but ${dllName} is missing from the mod (${missingPaths}).\n` +
      `  This happens when Mods/${NAME} was replaced with a fresh copy of the ArabicSupport mod: the worker DLL lives in that folder.\n` +
      `  Run "npm run build:worker" (needs the .NET SDK) and build again - "npm run build" runs it automatically.`
    );
  }
}

// ---------------------------------------------------------------------------
// 3) Every other mod of Mods/: About.xml + its own Arabic Languages/ folder(s) reshaped + bidi-js
// ---------------------------------------------------------------------------

// Language folders of a mod: "Arabic", "Arabic (العربية)", "ar", "ar-SA", ...
const isArabicFolder = (name: string) =>
  /[\u0600-\u06FF]/.test(name) || /arab/i.test(name) || /^ar([\s\-_(\[]|$)/i.test(name);

/** Every <Languages>/<Arabic folder> inside a mod, at any depth (1.5/Languages, Common/Languages, ...). */
function findArabicLanguageFolders(dir: string): string[] {
  const found: string[] = [];
  for (const sub of subDirs(dir)) {
    const full = path.join(dir, sub);
    if (sub.toLowerCase() === 'languages') {
      found.push(...subDirs(full).filter(isArabicFolder).map(d => path.join(full, d)));
    } else {
      found.push(...findArabicLanguageFolders(full));
    }
  }
  return found;
}

function buildMods() {
  if (!fs.existsSync(MODS_DIR)) return;
  for (const mod of subDirs(MODS_DIR).sort()) {
    if (mod.toLowerCase() === NAME.toLowerCase()) continue; // packaging target, handled above

    const src = path.join(MODS_DIR, mod);
    const dest = path.join(OUT_MODS_DIR, mod);
    copyDir(src, dest);

    const about = processAbout(dest);
    let count = 0;
    const folders = findArabicLanguageFolders(src);
    for (const folder of folders) {
      count += processFolder(path.join(dest, path.relative(src, folder)));
    }
    console.log(
      `  [MOD] ${rel(src)} -> ${rel(dest)}: About.xml ${about ? 'reshaped + bidi-js' : 'unchanged'}, ` +
      `${count} file(s) in ${folders.length} Arabic Languages/ folder(s) reshaped + bidi-js, rest untouched`
    );
  }
}

// ---------------------------------------------------------------------------

function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.rmSync(OUT_DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_MODS_DIR, { recursive: true });

  console.log(`\n[1/3] ${NAME} mod (packaging target)`);
  const modDir = copyShell();

  console.log(`\n[2/3] Core + DLC translation packs -> ${NAME}/Languages (merged) and dist/Data (Data.zip)`);
  buildData(modDir);

  verifyLanguageWorker(modDir);

  console.log('\n[3/3] Other mods of Mods/ (About.xml + their own Languages/ folders)');
  buildMods();

  if (failures.length > 0) {
    console.error(`\n❌ ${failures.length} file(s) could not be processed:`);
    failures.forEach(f => console.error(`  - ${f}`));
    process.exit(1);
  }
  console.log(`\n✅ Built ${rel(OUT_DIR)} and ${rel(OUT_DATA_DIR)}`);
}

try {
  main();
} catch (err: any) {
  console.error(`\n❌ ${err?.message ?? err}`);
  process.exit(1);
}
