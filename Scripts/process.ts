import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import reshaper from 'arabic-reshaper';
import bidiFactory from 'bidi-js';

const bidi = bidiFactory();

const richTextTags = new Set([
  'b', 'i', 'size', 'color', 'material', 'quad', 'a', 'align', 'cspace', 'font', 
  'indent', 'line-height', 'line-indent', 'link', 'lowercase', 'uppercase', 
  'smallcaps', 'margin', 'mark', 'mspace', 'noparse', 'nobr', 'page', 'pos', 
  'space', 'sprite', 's', 'u', 'voffset', 'width'
]);

function isOpeningRichTextTag(tag: string): boolean {
  if (tag.startsWith('(*') && tag.endsWith(')')) return true;
  if (!tag.startsWith('<') || tag.startsWith('</') || tag.endsWith('/>')) return false;
  const tagNameMatch = tag.match(/^<([a-zA-Z0-9-]+)/);
  if (!tagNameMatch) return false;
  return richTextTags.has(tagNameMatch[1].toLowerCase());
}

function isClosingRichTextTag(tag: string): boolean {
  if (tag.startsWith('(/') && tag.endsWith(')')) return true;
  if (!tag.startsWith('</')) return false;
  const tagNameMatch = tag.match(/^<\/([a-zA-Z0-9-]+)>/);
  if (!tagNameMatch) return false;
  return richTextTags.has(tagNameMatch[1].toLowerCase());
}

function fixInvertedTags(text: string): string {
  const tokens: { type: 'text' | 'tag', value: string, name?: string, isOpening?: boolean, isClosing?: boolean }[] = [];
  let lastIndex = 0;
  const tagRegex = /<.*?>|\(\*.*?\)|\(\/.*?\)/g;
  let match;

  while ((match = tagRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.substring(lastIndex, match.index) });
    }
    
    const tag = match[0];
    const isClosing = isClosingRichTextTag(tag);
    const isOpening = isOpeningRichTextTag(tag);
    let name = '';
    if (isClosing) {
      if (tag.startsWith('(/')) {
        name = tag.substring(2, tag.length - 1).toLowerCase();
      } else {
        name = tag.match(/^<\/([a-zA-Z0-9-]+)>/)?.[1]?.toLowerCase() || '';
      }
    }
    if (isOpening) {
      if (tag.startsWith('(*')) {
        name = tag.substring(2, tag.length - 1).toLowerCase();
      } else {
        name = tag.match(/^<([a-zA-Z0-9-]+)/)?.[1]?.toLowerCase() || '';
      }
    }
    
    tokens.push({ type: 'tag', value: tag, name, isOpening, isClosing });
    lastIndex = match.index + tag.length;
  }
  
  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.substring(lastIndex) });
  }

  const stack: number[] = [];
  
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'tag' && t.isClosing) {
      stack.push(i);
    } else if (t.type === 'tag' && t.isOpening) {
      for (let j = stack.length - 1; j >= 0; j--) {
        const stackIndex = stack[j];
        if (tokens[stackIndex].name === t.name) {
          const temp = tokens[stackIndex].value;
          tokens[stackIndex].value = tokens[i].value;
          tokens[i].value = temp;
          
          tokens[stackIndex].isClosing = false;
          tokens[stackIndex].isOpening = true;
          tokens[i].isClosing = true;
          tokens[i].isOpening = false;
          
          stack.splice(j, 1);
          break;
        }
      }
    }
  }

  return tokens.map(t => t.value).join('');
}

// ---------------------------------------------------------------------------
// Visual-order helpers
// ---------------------------------------------------------------------------

const RTL_REGEX = /[\u0600-\u06FF\u0590-\u05FF\uFE70-\uFEFF\uFB50-\uFDFF]/;

/** True when the text has any Arabic / Hebrew letter. Files without one need no processing at all. */
export const hasRtl = (text: string): boolean => RTL_REGEX.test(text);

// Everything that must pass through the game untouched (variables, rule references, rich-text tags, ...).
// Source kept as a string so it can be combined with SWITCH_SRC below (see buildPlaceholderRegex).
const PLACEHOLDER_SRC = String.raw`\(\{+[^{}]*\}+\)|\{+[^{}]*\}+|<.*?>|\(\*.*?\)|\(\/.*?\)|\-\>|\[.*?\]`;
// Same, but a "({KEY ? a : b})" is not swallowed whole - the switch inside it still has to be processed.
const PLACEHOLDER_SRC_SWITCH_AWARE = PLACEHOLDER_SRC.replace(
  String.raw`\(\{+[^{}]*\}+\)`,
  String.raw`\(\{+(?!\s*[A-Za-z0-9_]+\s*\?)[^{}]*\}+\)`
);

// Gender / plural switches:  {PAWN_gender ? he : she}   {OTHERPAWN_gender ? قتل : قتلت}
// {PAWNSALIVECOUNT_multiple ? a : b}  ... i.e. "{ KEY ? branch (: branch)* }".
// The game replaces the whole block with ONE branch at runtime, so every branch has to be stored in
// visual order (shaped + reversed) exactly like a normal line - it is NOT enough to leave it alone.
const SWITCH_SRC = String.raw`\{\s*[A-Za-z0-9_]+\s*\?[^{}]*\}`;
const SWITCH_BLOCK = /^\{(\s*[A-Za-z0-9_]+\s*\?)([^{}]*)\}$/;

function buildPlaceholderRegex(withSwitches: boolean): RegExp {
  return new RegExp(withSwitches ? `${SWITCH_SRC}|${PLACEHOLDER_SRC_SWITCH_AWARE}` : PLACEHOLDER_SRC, 'g');
}

// Markers that stand in for a finished switch block - or for a placeholder that is one word of a run of
// placeholders (see consecutiveWordPlaceholders) - while the line is reordered.
// They are right-to-left letters (Thaana + Syriac, never used in game text) so that the block is ordered
// like Arabic text next to other placeholders. The ordinary placeholder markers (U+E000..) are left-to-right,
// which is right for a lone name / number but would keep "[PAWN_nameDef] {PAWN_gender ? ..}" - and
// "[INITIATOR_nameDef] [talkedabout] [subject]" - in the wrong order: bidi keeps neighbouring left-to-right
// items in their written order, while the Arabic around them is reversed, so the sentence came out scrambled.
const SWITCH_MARKER_POOL: string[] = [];
for (let c = 0x0780; c <= 0x07A5; c++) SWITCH_MARKER_POOL.push(String.fromCharCode(c));
for (let c = 0x0712; c <= 0x072F; c++) SWITCH_MARKER_POOL.push(String.fromCharCode(c));
const SWITCH_MARKER_CLASS = /[\u0712-\u072F\u0780-\u07A5]/g;

/** Reorders one already-shaped, placeholder-free line into the visual (left-to-right drawing) order. */
function toVisualOrder(subLine: string): string {
  const embeddingLevels = bidi.getEmbeddingLevels(subLine, 'rtl');
  const flips = bidi.getReorderSegments(subLine, embeddingLevels);
  
  let outputArr = subLine.split('');
  for (const flip of flips) {
    const start = flip[0];
    const end = flip[1];
    const reversed = outputArr.slice(start, end + 1).reverse();
    for (let i = 0; i < reversed.length; i++) {
      outputArr[start + i] = reversed[i];
    }
  }
  
  let visualStr = "";
  for (let j = 0; j < outputArr.length; j++) {
    let char = outputArr[j];
    const mirrored = bidi.getMirroredCharacter(char);
    visualStr += mirrored || char;
  }

  return visualStr;
}

/** One branch of a switch (text between '?' / ':' / '}'), already shaped. Keeps its surrounding spaces. */
function branchToVisualOrder(branch: string): string {
  const core = branch.trim();
  if (!core || !RTL_REGEX.test(core)) return branch; // e.g. leftover English "have"/"Boy": nothing to fix
  const lead = branch.substring(0, branch.indexOf(core));
  const trail = branch.substring(lead.length + core.length);

  // Protect nested [rule refs], <tags>, (*tags) etc. exactly like the main line does.
  const { marked, restore } = protectPlaceholders(core, false);
  return lead + restore(toVisualOrder(marked)) + trail;
}

/** "{KEY ? a : b}" -> same block with every branch in visual order. The "{KEY ? ... : ...}" skeleton is kept. */
function switchToVisualOrder(block: string): string {
  const m = block.match(SWITCH_BLOCK);
  if (!m) return block;
  const [, head, body] = m;
  return `{${head}${body.split(':').map(branchToVisualOrder).join(':')}}`;
}

// ---------------------------------------------------------------------------
// Placeholders that sit next to each other
// ---------------------------------------------------------------------------

// Placeholders that only format (rich-text tags, "(*Name)" / "(/Name)", "->"). They take no room in the sentence, so
// they never separate two words.
const FORMATTING_PLACEHOLDER = /^(?:<.*>|\(\*.*\)|\(\/.*\)|->)$/;

// What may stand between two placeholders for them to still be consecutive words of one sentence: nothing, spaces,
// or sentence punctuation. Anything else ("{0}/{1}", "{0}x {1}", "{Key:A}-{Key:B}", text, ...) is a number-like
// join that has to stay in its written order.
const WORD_GAP = /^[\s.,،:;؛!?؟…]*$/;

// The same inside a generated NAME ("[syl]-[syl][end]", "[syl]'[syl]"): there a hyphen or an apostrophe may join two
// pieces as well. Not allowed in sentences, where "{0}-{1}" is a range of numbers and has to stay as written.
const NAME_GAP = /^[\s.,،:;؛!?؟…\-'’]*$/;

// Just the joiner of a name: "[hyphenPrefix]-[keyDeity]ية" has nothing but a hyphen between its two pieces.
const NAME_JOINER = /^[\-'’]+$/;

// A placeholder written directly against Latin letters or digits ("{1}px", "{0}x", "x{2}") forms one left-to-right
// unit with them, so it is left alone.
const LATIN_OR_DIGIT = /[A-Za-z0-9]/;

interface FoundPlaceholder {
  text: string;
  start: number;
  end: number;
}

/**
 * Indexes (into `found`) of the placeholders that are consecutive words of one sentence, e.g.
 * "[INITIATOR_nameDef] [talkedabout] [subject]" or "[PersonalCharacteristic][RECIPIENT_possessive]".
 *
 * Each of them expands at runtime into a chunk of Arabic text that is already in visual order, so the chunks have to
 * be put in the right-to-left order of the sentence, exactly like the words around them. Switch blocks are not
 * listed: they always get a right-to-left marker.
 */
function consecutiveWordPlaceholders(
  text: string,
  found: FoundPlaceholder[],
  withSwitches: boolean,
  allowedGap: RegExp = WORD_GAP,
  isArabicPiece?: (placeholder: string) => boolean
): Set<number> {
  const result = new Set<number>();
  // "{replace: [rule]; "|M|"-"{1} [adj]"; ...}" is a grammar directive, not a sentence: leave its pieces as they are.
  if (text.includes('{replace:')) return result;

  let prev = -1; // the last placeholder that is a word of the sentence
  for (let k = 0; k < found.length; k++) {
    const f = found[k];
    if (FORMATTING_PLACEHOLDER.test(f.text)) continue;
    if (withSwitches && SWITCH_BLOCK.test(f.text)) {
      prev = -1;
      continue;
    }
    if (LATIN_OR_DIGIT.test(text.charAt(f.start - 1)) || LATIN_OR_DIGIT.test(text.charAt(f.end))) {
      prev = -1;
      continue;
    }
    if (prev >= 0) {
      // Everything between prev and k is formatting (anything else would have moved or reset prev).
      let gap = '';
      let pos = found[prev].end;
      for (let j = prev + 1; j < k; j++) {
        gap += text.slice(pos, found[j].start);
        pos = found[j].end;
      }
      gap += text.slice(pos, f.start);
      // Two pieces of a name joined by a hyphen / apostrophe are words of the same phrase too, but only when both are
      // keywords known to expand into Arabic: "{0}-{1}" and "[Digit]-[Digit]" are number ranges and stay as written.
      const joinedName = isArabicPiece !== undefined && NAME_JOINER.test(gap) &&
        isArabicPiece(found[prev].text) && isArabicPiece(f.text);
      if (allowedGap.test(gap) || joinedName) {
        result.add(prev);
        result.add(k);
      }
    }
    prev = k;
  }
  return result;
}

/**
 * Replaces every placeholder of an already-shaped line by a one-character marker, so that bidi-js reorders the Arabic
 * around them, and returns the function that puts the placeholders back into the reordered line.
 *
 *   - switch blocks and consecutive word placeholders get a right-to-left marker (ordered like Arabic words);
 *   - every other placeholder keeps a left-to-right marker (a lone name / number / tag stays in one piece).
 */
function protectPlaceholders(
  text: string,
  withSwitches: boolean,
  allowedGap: RegExp = WORD_GAP,
  isArabicPiece?: (placeholder: string) => boolean
): { marked: string; restore: (visual: string) => string } {
  const found: FoundPlaceholder[] = [];
  for (const m of text.matchAll(buildPlaceholderRegex(withSwitches))) {
    found.push({ text: m[0], start: m.index!, end: m.index! + m[0].length });
  }
  const words = consecutiveWordPlaceholders(text, found, withSwitches, allowedGap, isArabicPiece);

  const freeRtlMarkers = SWITCH_MARKER_POOL.filter(ch => !text.includes(ch));
  const rtlMarkers = new Map<string, string>(); // right-to-left marker -> text that replaces it
  const ltrMarkers: string[] = [];              // U+E000 + index -> placeholder

  let marked = '';
  let pos = 0;
  found.forEach((f, k) => {
    marked += text.slice(pos, f.start);
    pos = f.end;
    const isSwitch = withSwitches && SWITCH_BLOCK.test(f.text);
    if ((isSwitch || words.has(k)) && freeRtlMarkers.length > 0) {
      const marker = freeRtlMarkers.shift()!;
      rtlMarkers.set(marker, isSwitch ? switchToVisualOrder(f.text) : f.text);
      marked += marker;
    } else {
      ltrMarkers.push(f.text);
      marked += String.fromCharCode(0xE000 + ltrMarkers.length - 1);
    }
  });
  marked += text.slice(pos);

  const restore = (visual: string): string => {
    let restored = visual.replace(/[\uE000-\uF8FF]/g, (m) => ltrMarkers[m.charCodeAt(0) - 0xE000]);
    if (rtlMarkers.size > 0) {
      restored = restored.replace(SWITCH_MARKER_CLASS, (m) => rtlMarkers.get(m) ?? m);
    }
    return restored;
  };
  return { marked, restore };
}

export interface ProcessOptions {
  /**
   * The text belongs to a file that defines play-log / battle-log entries (see definesLogEntries).
   * Every rule of such a file is a piece of the log sentence, so a rule that is nothing but placeholders - e.g.
   * "r_logentry->[INITIATOR_definite] [firedat] [RECIPIENT_definite]." - is an Arabic sentence template as well and
   * is put into right-to-left order, although it has no Arabic letter of its own.
   */
  logRules?: boolean;
  /**
   * The rule keywords that expand into Arabic text (see Scripts/keywords.ts). With it, a rule that is nothing but such
   * keywords written against each other - a name generator like "PlaceOutlander->[SylE][place_end]" - is put into
   * right-to-left order as well: its pieces are Arabic syllables / words of one name, and the first syllable has to
   * come out on the right, like the first letter of a word.
   */
  arabicKeywords?: ReadonlySet<string>;
}

/**
 * True when a file defines log entries, i.e. has an `r_logentry` rule outside its comments. A file with a
 * `damage_source` rule counts too: those rules only exist to be a part of the damage log entries (the DLCs add
 * theirs in files of their own).
 */
export const definesLogEntries = (xml: string): boolean =>
  /<li>\s*(?:r_logentry|damage_source)\s*(?:\([^)]*\))?\s*->/.test(xml.replace(/<!--[\s\S]*?-->/g, ''));

/**
 * True when an XML file has a generated-name rule (see ProcessOptions.arabicKeywords) that processText would reorder.
 * Such a file can be made of nothing but "[SylE][place_end]" rules, with no Arabic letter at all, and still needs
 * processing.
 */
export function definesNameRules(xml: string, arabicKeywords: ReadonlySet<string>): boolean {
  for (const m of xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<li>([^<]*)<\/li>/g)) {
    if (processText(m[1].trim(), { arabicKeywords }) !== m[1].trim()) return true;
  }
  return false;
}

/**
 * A rule made only of word placeholders and spaces / sentence punctuation, with no letters of its own. One placeholder
 * is enough: "[skillAdv]" with a leading space or "[action]." with a final full stop also change sides when the chunk
 * is written in visual order.
 */
function isPlaceholderSentence(body: string): boolean {
  const found: FoundPlaceholder[] = [];
  for (const m of body.matchAll(buildPlaceholderRegex(true))) {
    found.push({ text: m[0], start: m.index!, end: m.index! + m[0].length });
  }
  const words = found.filter(f => !FORMATTING_PLACEHOLDER.test(f.text));
  if (words.length < 1) return false;
  let rest = body;
  for (let k = found.length - 1; k >= 0; k--) rest = rest.slice(0, found[k].start) + rest.slice(found[k].end);
  return WORD_GAP.test(rest);
}

/**
 * A generated name: a rule made only of [keyword] pieces that expand into Arabic, at least two of them written directly
 * against each other (or joined by a hyphen / apostrophe) - "[SylE][place_end]", "[syl]-[syl][end]", "[firstName]
 * [Syl][End]". Pieces that are only separated by spaces ("[bandit] [camp]") are not treated as a name: they are words
 * of a phrase whose order the translation may already have chosen. A piece that is not a known Arabic keyword
 * ("[Digit][Digit]", "[PAWN_nameDef]") keeps the rule exactly as written.
 */
function isNameRule(body: string, keywords: ReadonlySet<string>): boolean {
  if (/[{}<>]|\(\*|\(\/|->/.test(body)) return false;
  const refs = [...body.matchAll(/\[([^\[\]]*)\]/g)];
  if (refs.length < 2) return false;
  if (!refs.every((m) => keywords.has(m[1].trim()))) return false;

  let glued = false;
  let rest = '';
  let pos = 0;
  for (let k = 0; k < refs.length; k++) {
    const gap = body.slice(pos, refs[k].index!);
    rest += gap;
    if (k > 0 && /^[\-'’]*$/.test(gap)) glued = true;
    pos = refs[k].index! + refs[k][0].length;
  }
  rest += body.slice(pos);
  return glued && NAME_GAP.test(rest);
}

/**
 * A sentence of [keyword] pieces that expand into Arabic, with sentence punctuation after the pieces - "[intro].
 * [story].", "[title]: [subtitle]", or just "[sentence].". The punctuation is the proof that the rule is written in
 * reading order: the pieces are sentences / phrases of the text, so they are put into right-to-left order like the
 * words of a sentence, and the full stop moves to the end of the sentence (its left side).
 *
 * Not touched: pieces that are only separated by spaces ("[bandit] [camp]", the translation may have written them in
 * the order they are drawn in), and a rule that starts with its punctuation (".[b] .[a]" is already in drawn order).
 */
function isPunctuatedPhraseRule(body: string, keywords: ReadonlySet<string>): boolean {
  if (/[{}<>]|\(\*|\(\/|->/.test(body)) return false;
  if (/^\s*[.,\u060C:;\u061B!?\u061F\u2026]/.test(body)) return false;
  const refs = [...body.matchAll(/\[([^\[\]]*)\]/g)];
  if (refs.length < 1) return false;
  if (!refs.every((m) => keywords.has(m[1].trim()))) return false;

  let rest = '';
  let pos = 0;
  let punctuated = false;
  for (let k = 0; k < refs.length; k++) {
    const gap = body.slice(pos, refs[k].index!);
    rest += gap;
    if (k > 0 && /[.,\u060C:;\u061B!?\u061F\u2026]/.test(gap)) punctuated = true;
    pos = refs[k].index! + refs[k][0].length;
  }
  const tail = body.slice(pos);
  rest += tail;
  // "[a]. [b]" has its punctuation between the pieces; a lone "[a]." has it after the piece.
  if (refs.length === 1 && /[.,\u060C:;\u061B!?\u061F\u2026]/.test(tail)) punctuated = true;
  return punctuated && WORD_GAP.test(rest);
}

/**
 * Arabic reshaping + bidi-js for one piece of text (a Keyed / DefInjected value or a line of a .txt file).
 *
 * This is the only transformation the build applies. Lines without Arabic letters are returned unchanged
 * (except placeholder-only rules of log files, see ProcessOptions.logRules).
 * Placeholders, rich-text tags and gender/plural switches are protected while the line is reshaped and reordered.
 */
export function processText(text: string, options: ProcessOptions = {}): string {
  if (!text || typeof text !== 'string') return text;

  // Split by \n or literal \n, keeping the delimiters
  const parts = text.split(/(\\n|\r\n|\n)/);
  // "rule->first line\n\nsecond paragraph": the paragraphs after the first one have no "rule->" of their own.
  const isRule = /^[^\u0600-\u06FF\u0590-\u05FF\uFE70-\uFEFF\uFB50-\uFDFF]+?->/.test(parts[0]);

  const keywords = options.arabicKeywords;
  const isArabicPiece = keywords
    ? (placeholder: string): boolean => /^\[[^\[\]]*\]$/.test(placeholder) && keywords.has(placeholder.slice(1, -1).trim())
    : undefined;

  for (let i = 0; i < parts.length; i += 2) {
    let line = parts[i];
    if (!line) continue;

    // "rule->text" prefix of RulePack entries stays exactly as written.
    let prefix = '';
    const prefixMatch = line.match(/^([^\u0600-\u06FF\u0590-\u05FF\uFE70-\uFEFF\uFB50-\uFDFF]+?->)/);
    if (prefixMatch) {
      prefix = prefixMatch[1];
      line = line.substring(prefix.length);
    }

    let gap = WORD_GAP;
    if (!RTL_REGEX.test(line)) {
      if ((prefix || isRule) && options.arabicKeywords && isNameRule(line, options.arabicKeywords)) {
        gap = NAME_GAP;
      } else if ((prefix || isRule) && options.arabicKeywords && isPunctuatedPhraseRule(line, options.arabicKeywords)) {
        // Processed like any other sentence of pieces (WORD_GAP).
      } else if (!(options.logRules && prefix && isPlaceholderSentence(line))) {
        continue;
      }
    }

    // 1) Arabic reshaping (letters get their joined forms)
    const shaped = reshaper.convertArabic(line);

    // 2) Protect everything the game replaces or interprets at runtime
    const { marked, restore } = protectPlaceholders(shaped, true, gap, isArabicPiece);

    // 3) bidi-js (visual order)
    // 4) Put the protected parts back
    const finalLine = restore(toVisualOrder(marked));

    // Reordering also reverses <b>...</b> style tag pairs: put them back in opening-before-closing order.
    parts[i] = prefix + fixInvertedTags(finalLine);
  }

  return parts.join('');
}

// ---------------------------------------------------------------------------
// WordInfo lookup tables (WordInfo/Plural.txt, WordInfo/Dual.txt, ...)
// ---------------------------------------------------------------------------

/** True for a WordInfo lookup table file (WordInfo/*.txt), at any depth and for any language folder. */
export const isWordInfoFile = (file: string): boolean =>
  /(^|[\\/])WordInfo[\\/].*\.txt$/i.test(file);

/**
 * WordInfo tables are `key; value` lines: the key is a label exactly as it appears in DefInjected, and the
 * game looks it up again at runtime, so key and value must each be shaped + reordered on their own.
 *
 * Running processText on a whole line would reverse the line as one string, which puts the value before the
 * key and breaks the table. So every field is processed separately and the `key; value` order is kept.
 *
 * Keys and values are trimmed (RimWorld trims every field too) and joined with "; " for readability.
 * Empty fields are dropped by the game's parser, so they are not produced here - Scripts/check-wordinfo.ts
 * verifies the tables.
 */
export function processWordInfoText(text: string): string {
  if (!text || typeof text !== 'string') return text;

  return text
    .split('\n')
    .map((line) => {
      const cr = line.endsWith('\r') ? '\r' : '';
      const body = cr ? line.slice(0, -1) : line;
      // Comment lines are left exactly as they are.
      if (!body || !hasRtl(body) || body.trimStart().startsWith('//')) return line;

      const fields = body.split(';').map((field) => field.trim()).filter((field) => field.length > 0);
      const processed = fields.length < 2
        ? processText(body)
        : fields.map((field) => processText(field)).join('; ');
      return processed + cr;
    })
    .join('\n');
}

/** Runs processText on every text value of an XML translation file. Throws if the file is not well-formed XML. */
export function processXml(xmlString: string, arabicKeywords?: ReadonlySet<string>): string {
  const options: ProcessOptions = { logRules: definesLogEntries(xmlString), arabicKeywords };
  const parseErrors: string[] = [];
  const parser = new DOMParser({
    errorHandler: {
      // xmldom reports some real mistakes (e.g. a mismatched closing tag) only as warnings
      warning: (msg: string) => { parseErrors.push(msg); },
      error: (msg: string) => { parseErrors.push(msg); },
      fatalError: (msg: string) => { parseErrors.push(msg); },
    },
  } as any);
  const doc = parser.parseFromString(xmlString, 'application/xml');

  if (parseErrors.length > 0 || doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new Error(`XML is not well-formed: ${(parseErrors[0] || 'parser error').trim().replace(/\s+/g, ' ')}`);
  }

  function processLeafNodes(node: any) {
    if (node.childNodes && node.childNodes.length > 0) {
      let hasElementChild = false;
      for (let i = 0; i < node.childNodes.length; i++) {
        if (node.childNodes[i].nodeType === 1) {
          hasElementChild = true;
          processLeafNodes(node.childNodes[i]);
        }
      }
      if (!hasElementChild && node.textContent) {
        const text = node.textContent.trim();
        const processed = processText(text, options);
        // A log rule such as "skillAdv-> بحماس" starts with a space that separates it from the word before it. In
        // visual order that space ends up at the END of the chunk, and trimming it would glue the two words together.
        const spaceAfterArrow = options.logRules && /^[^\u0600-\u06FF\u0590-\u05FF\uFE70-\uFEFF\uFB50-\uFDFF]*?->\s/.test(text);
        node.textContent = spaceAfterArrow ? processed.trimStart() : processed.trim();
      }
    }
  }
  processLeafNodes(doc.documentElement);

  return new XMLSerializer().serializeToString(doc);
}
