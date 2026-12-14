// Which rule keywords of the translation expand into Arabic text?
//
// The build puts every Arabic string into visual (left-to-right drawing) order, one rule alternative at a time. A
// rule that is made of nothing but other rules, e.g. a name generator
//
//     PlaceOutlander->[SylE][place_end]        (SylE = "تيد", place_end = "ان"  ->  "تيدان")
//
// has no Arabic letter of its own, so process.ts can not tell from the line alone whether its pieces are Arabic
// chunks (whose order has to be reversed, like the words of an Arabic sentence) or Latin / numeric chunks such as
// "[Digit][Digit]" (which must stay as written). The answer is in the pieces: this module reads every rule keyword of
// Data/ (rulesStrings of the DefInjected files and the word lists of rulesFiles) and says which keywords expand into
// Arabic. process.ts then reorders such a rule only when all of its pieces are Arabic.

import * as fs from 'fs';
import * as path from 'path';
import { hasRtl } from './process';

/** keyword -> every alternative text it can expand to (rules of rulesStrings + lines of the rulesFiles lists). */
export type RuleAlternatives = Map<string, string[]>;

// "keyword->text" and "keyword(constraints)->text"
const RULE_LINE = /^\s*([A-Za-z0-9_.]+)\s*(?:\([^)]*\))?\s*->([\s\S]*)$/;
const REFERENCE = /\[([^\[\]]+)\]/g;

const decodeEntities = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function getAllFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...getAllFiles(full));
    else results.push(full);
  }
  return results;
}

function add(map: RuleAlternatives, keyword: string, text: string): void {
  const list = map.get(keyword);
  if (list) list.push(text);
  else map.set(keyword, [text]);
}

/** The lines of a word list the way the game reads them: no BOM, no blank lines, no `//` comments. */
function wordListLines(file: string): string[] {
  return fs.readFileSync(file, 'utf-8')
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('//'));
}

/**
 * Reads the rule keywords of one language folder of one pack (Data/<pack>/Languages/<language>) into `map`.
 * `lists` collects the word lists the keywords of rulesFiles point to: relative path (without .txt) -> file.
 */
function readLanguageFolder(langDir: string, map: RuleAlternatives, pendingFiles: [string, string][]): void {
  const defDir = path.join(langDir, 'DefInjected');
  if (!fs.existsSync(defDir)) return;

  for (const file of getAllFiles(defDir)) {
    if (path.extname(file).toLowerCase() !== '.xml') continue;
    const xml = fs.readFileSync(file, 'utf-8').replace(/<!--[\s\S]*?-->/g, '');

    for (const block of xml.matchAll(/<([\w.]*\.rulesStrings)>([\s\S]*?)<\/\1>/g)) {
      for (const li of block[2].matchAll(/<li>([\s\S]*?)<\/li>/g)) {
        const rule = decodeEntities(li[1]).match(RULE_LINE);
        if (rule) add(map, rule[1], rule[2].trim());
      }
    }
    for (const block of xml.matchAll(/<([\w.]*\.rulesFiles)>([\s\S]*?)<\/\1>/g)) {
      for (const li of block[2].matchAll(/<li>([\s\S]*?)<\/li>/g)) {
        const rule = decodeEntities(li[1]).match(RULE_LINE);
        if (rule) pendingFiles.push([rule[1], rule[2].trim()]);
      }
    }
  }
}

/** Every rule keyword of Data/ (all packs, all languages) with all of its alternatives. */
export function collectRuleAlternatives(dataDir: string): RuleAlternatives {
  const map: RuleAlternatives = new Map();
  const pendingFiles: [string, string][] = [];
  const stringsRoots: string[] = [];

  for (const pack of fs.readdirSync(dataDir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const languagesDir = path.join(dataDir, pack.name, 'Languages');
    if (!fs.existsSync(languagesDir)) continue;
    for (const lang of fs.readdirSync(languagesDir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
      const langDir = path.join(languagesDir, lang.name);
      readLanguageFolder(langDir, map, pendingFiles);
      stringsRoots.push(path.join(langDir, 'Strings'));
    }
  }

  // "keyword->Words/Nouns/Animals" is the list Strings/Words/Nouns/Animals.txt of every pack (the build appends them).
  for (const [keyword, listPath] of pendingFiles) {
    for (const root of stringsRoots) {
      const file = path.join(root, `${listPath}.txt`);
      if (!fs.existsSync(file)) continue;
      for (const line of wordListLines(file)) add(map, keyword, line);
    }
  }
  return map;
}

/** The text of a name joiner: nothing but hyphens / apostrophes. */
const NAME_JOINER_TEXT = /^[\-'\u2019]+$/;

/** Share of the alternatives of a keyword that must be Arabic for the keyword to count as Arabic. */
export const ARABIC_SHARE = 0.5;

/**
 * The keywords that expand into Arabic text: more than half of their alternatives either have an Arabic letter or are
 * made of other Arabic keywords only (a rule such as "name->[first] [second]"). Computed to a fixed point, so a chain
 * of such rules is followed to the end.
 */
export function arabicKeywordsOf(alternatives: RuleAlternatives): Set<string> {
  const arabic = new Set<string>();

  // A joiner keyword ("maybeHyphen->", "maybeHyphen->-", "connector->'") has no letters, so it is neither Arabic nor
  // Latin: it is one of the pieces of a name, and must not keep the name's other pieces from being reordered.
  for (const [keyword, texts] of alternatives) {
    const filled = texts.filter((text) => text.length > 0);
    if (filled.length > 0 && filled.every((text) => NAME_JOINER_TEXT.test(text))) arabic.add(keyword);
  }

  // "[ANYPAWN_nameFull]": the name of a pawn, which only the game can fill in (no rule of Data/ defines it), is just a
  // name - it says nothing about the language of the keyword: "author_storyname" is either a pawn name or an Arabic
  // title with a name.
  const isPawnName = (text: string): boolean => {
    if (hasRtl(text) || text.replace(REFERENCE, '').trim() !== '') return false;
    const refs = [...text.matchAll(REFERENCE)].map((m) => m[1].trim());
    return refs.length > 0 && refs.every((ref) => !alternatives.has(ref) && /_name/.test(ref));
  };

  const isArabicAlternative = (text: string): boolean => {
    if (hasRtl(text)) return true;
    const refs = [...text.matchAll(REFERENCE)].map((m) => m[1].trim());
    return refs.length > 0 && refs.every((ref) => arabic.has(ref));
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (const [keyword, texts] of alternatives) {
      if (arabic.has(keyword)) continue;
      // An empty alternative ("maybe_x->") is "nothing": it says nothing about the language of the keyword.
      const filled = texts.filter((text) => text.length > 0 && !isPawnName(text));
      if (filled.length === 0) continue;
      const share = filled.filter(isArabicAlternative).length / filled.length;
      if (share > ARABIC_SHARE) {
        arabic.add(keyword);
        changed = true;
      }
    }
  }
  return arabic;
}

/**
 * The keywords that can expand into more than one line ("\\n" in a rule): a rule made of such pieces is a column of
 * paragraphs, which are drawn top to bottom, so their order must never be reversed. Any alternative with a line break
 * - or any alternative that uses a keyword with one - is enough.
 */
export function multilineKeywordsOf(alternatives: RuleAlternatives): Set<string> {
  const multiline = new Set<string>();
  const isMultiline = (text: string): boolean =>
    /\\n|\n/.test(text) || [...text.matchAll(REFERENCE)].some((m) => multiline.has(m[1].trim()));

  let changed = true;
  while (changed) {
    changed = false;
    for (const [keyword, texts] of alternatives) {
      if (multiline.has(keyword) || !texts.some(isMultiline)) continue;
      multiline.add(keyword);
      changed = true;
    }
  }
  return multiline;
}

/**
 * The keywords that carry a "{replace: ...}" grammar directive (or use a keyword that does): the game rewrites the text
 * that the whole rule expands into, so the pieces of such a rule have to stay exactly where they are written.
 */
export function replaceKeywordsOf(alternatives: RuleAlternatives): Set<string> {
  const replaced = new Set<string>();
  const hasReplace = (text: string): boolean =>
    text.includes('{replace:') || [...text.matchAll(REFERENCE)].some((m) => replaced.has(m[1].trim()));

  let changed = true;
  while (changed) {
    changed = false;
    for (const [keyword, texts] of alternatives) {
      if (replaced.has(keyword) || !texts.some(hasReplace)) continue;
      replaced.add(keyword);
      changed = true;
    }
  }
  return replaced;
}

/**
 * Keywords that the game itself fills in at runtime (no rule of Data/ defines them) with a chunk of Arabic text: the
 * name of the key deity of an ideoligion, the label of a relic, the name of a ready-made ideoligion. They are
 * pieces of the same names as the keywords of Data/, so they count as Arabic keywords too.
 */
export const RUNTIME_ARABIC_KEYWORDS: readonly string[] = [
  'keyDeity',
  'thingLabel',
  'packIdeoName',
  'packIdeoNameStructure',
  // The subject of a book (a skill / interest label), written into the title and the description of a book.
  'subject_primary',
  'subject_primary_story',
];

/**
 * The keywords of Data/ that expand into Arabic text on ONE line (see arabicKeywordsOf and multilineKeywordsOf): the
 * pieces of a generated name or phrase, whose order has to be reversed for the right-to-left reading direction.
 */
export function collectArabicKeywords(dataDir: string): Set<string> {
  const alternatives = collectRuleAlternatives(dataDir);
  const multiline = multilineKeywordsOf(alternatives);
  const replaced = replaceKeywordsOf(alternatives);
  const keywords = new Set(
    [...arabicKeywordsOf(alternatives)].filter((keyword) => !multiline.has(keyword) && !replaced.has(keyword))
  );
  for (const keyword of RUNTIME_ARABIC_KEYWORDS) {
    if (!alternatives.has(keyword)) keywords.add(keyword);
  }
  return keywords;
}
