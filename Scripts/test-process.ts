// Tests for the build-time text pipeline, in particular the WordInfo table handling.
//
// The shipped translation is shaped (Arabic presentation forms) and reordered into visual order by
// Scripts/process.ts. That is right for ordinary strings, but a WordInfo line is `key; value`: reversing the
// whole line would move the value in front of the key and disable the table. These tests pin that behaviour
// down so a future change to process.ts cannot silently break the language worker's lookup data.
//
// Run: npm run test:process

import { processText, processWordInfoText, isWordInfoFile, processXml, definesLogEntries, definesNameRules } from './process';
import { arabicKeywordsOf, multilineKeywordsOf, replaceKeywordsOf } from './keywords';

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    return;
  }
  failures.push(detail ? `${name} (${detail})` : name);
}

function equals(name: string, expected: string, actual: string): void {
  check(name, expected === actual, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// --- isWordInfoFile ---------------------------------------------------------------------------------------

check('detects WordInfo tables', isWordInfoFile('Data/Core/Languages/Arabic/WordInfo/Plural.txt'));
check('detects nested WordInfo tables', isWordInfoFile('Mods/X/Languages/Arabic/WordInfo/Gender/Male.txt'));
check('detects Windows paths', isWordInfoFile('Data\\Core\\Languages\\Arabic\\WordInfo\\Dual.txt'));
check('ignores other txt files', !isWordInfoFile('Data/Core/Languages/Arabic/Strings/Words/Terrain.txt'));
check('ignores xml files', !isWordInfoFile('Data/Core/Languages/Arabic/WordInfo/Plural.xml'));

// --- field-by-field processing ---------------------------------------------------------------------------

const key = processText('دواء');
const plural = processText('أدوية');
const line = processWordInfoText('دواء; أدوية');

equals('key is shaped and reordered like a label', key, processText('دواء'));
equals('value is shaped and reordered like a label', plural, processText('أدوية'));

const fields = line.split(';').map((f) => f.trim());
check('line still has exactly two fields', fields.length === 2, JSON.stringify(line));
equals('key stays first', key, fields[0]);
equals('value stays second', plural, fields[1]);

check(
  'a whole-line processText would have produced a different (broken) order',
  processText('دواء; أدوية') !== line,
  JSON.stringify(processText('دواء; أدوية'))
);

// --- multiple lines and no-Arabic lines ------------------------------------------------------------------

const twoLines = processWordInfoText('دواء; أدوية\nمكون; مكونات');
check('line count is preserved', twoLines.split('\n').length === 2, JSON.stringify(twoLines));
const twoLineKeys = twoLines.split('\n').map((l) => l.split(';')[0].trim());
equals('first key stays first', processText('دواء'), twoLineKeys[0]);
equals('second key stays first', processText('مكون'), twoLineKeys[1]);

check('trailing newline is preserved', processWordInfoText('دواء; أدوية\n').endsWith('\n'));
check(
  'CRLF is preserved',
  processWordInfoText('دواء; أدوية\r\n').endsWith('\r\n'),
  JSON.stringify(processWordInfoText('دواء; أدوية\r\n'))
);

equals('Latin-only lines are untouched', 'medicine; medicines', processWordInfoText('medicine; medicines'));
equals('empty input stays empty', '', processWordInfoText(''));

// --- gender forms ----------------------------------------------------------------------------------------

const gendered = processWordInfoText('ممرض; ممرضون; ممرضون; ممرضات');
const genderedFields = gendered.split(';').map((f) => f.trim());
check('gendered row keeps four fields', genderedFields.length === 4, JSON.stringify(gendered));
equals('gendered row key stays first', processText('ممرض'), genderedFields[0]);
equals('gendered masculine form', processText('ممرضون'), genderedFields[2]);
equals('gendered feminine form', processText('ممرضات'), genderedFields[3]);

// --- comments --------------------------------------------------------------------------------------------

equals(
  'comment lines are left alone (the game logs them as parse errors, the build does not create them)',
  '// ThingDef',
  processWordInfoText('// ThingDef')
);

// --- placeholders that sit next to each other -----------------------------------------------------------
//
// A rule like "[INITIATOR_nameDef] [talkedabout] [subject] مع [RECIPIENT_nameDef]." is stored in visual order, and
// each placeholder expands into a chunk of Arabic text of its own. The chunks must therefore be written in the
// reverse of the reading order (drawn left to right) - the play log used to show them in the written order, which
// read as "subject talkedabout initiator with recipient".

const placeholders = (text: string): string[] => text.match(/\[[^\]]*\]|\{[^{}]*\}/g) ?? [];
const reversed = (list: string[]): string[] => [...list].reverse();

function placeholderOrder(name: string, source: string, expected: string[], options = {}): void {
  equals(name, JSON.stringify(expected), JSON.stringify(placeholders(processText(source, options))));
}

placeholderOrder(
  'log rule: neighbouring placeholders are reversed like the words around them',
  'r_logentry->[INITIATOR_nameDef] [talkedabout] [subject] مع [RECIPIENT_nameDef].',
  reversed(['[INITIATOR_nameDef]', '[talkedabout]', '[subject]', '[RECIPIENT_nameDef]'])
);
placeholderOrder(
  'log rule: placeholders after a word are reversed too',
  'r_logentry->[INITIATOR_nameDef] و [RECIPIENT_nameDef] [talkedabout] [subject].',
  reversed(['[INITIATOR_nameDef]', '[RECIPIENT_nameDef]', '[talkedabout]', '[subject]'])
);
placeholderOrder(
  'placeholders written without a space between them are reversed',
  'r_logentry->[INITIATOR_nameDef] أبدى اهتماماً بـ[PersonalCharacteristic][RECIPIENT_possessive].',
  reversed(['[INITIATOR_nameDef]', '[PersonalCharacteristic]', '[RECIPIENT_possessive]'])
);
placeholderOrder(
  'sentence punctuation between placeholders does not make them a number-like unit',
  'سبب: [A]، [B].',
  reversed(['[A]', '[B]'])
);
placeholderOrder(
  'rich-text tags between placeholders are ignored',
  '<color=#ff0000>[A]</color> [B] مع [C]',
  reversed(['[A]', '[B]', '[C]'])
);
placeholderOrder(
  'a gender switch next to a name keeps its place',
  '{PAWN_gender ? تحدث : تحدثت} [PAWN_nameDef] مع [OTHER_nameDef]',
  reversed(['{PAWN_gender ? تحدث : تحدثت}', '[PAWN_nameDef]', '[OTHER_nameDef]']).map((p) =>
    p.startsWith('{') ? placeholders(processText('{PAWN_gender ? تحدث : تحدثت}'))[0] : p)
);

// Number-like joins keep their written left-to-right order.
for (const source of [
  'يحتوي على {0} / {1} من البيرة.',
  'العمر {0}-{1}',
  'لا يوجد مسار إلى {0}x {1}.',
  '{0}: {1}px (الافتراضي)',
  'مفاتيح {Key:Up}-{Key:Left}-{Key:Down}',
]) {
  const original = placeholders(source);
  check(`number-like join stays in written order: ${source}`, placeholders(processText(source)).join('|') === original.join('|'), JSON.stringify(placeholders(processText(source))));
}

// A rule that is nothing but placeholders has no Arabic letter, so it is only ordered in files that define log entries.
const firedAt = 'r_logentry->[INITIATOR_definite] [firedat] [RECIPIENT_definite].';
equals('placeholder-only rule is left alone by default', firedAt, processText(firedAt));
equals(
  'placeholder-only log rule is put into right-to-left order',
  '.[RECIPIENT_definite] [firedat] [INITIATOR_definite]',
  processText(firedAt, { logRules: true }).replace(/^r_logentry->/, '')
);
equals(
  'single placeholder with a leading space: the space changes sides',
  'skillAdvMaybe->[skillAdv] ',
  processText('skillAdvMaybe-> [skillAdv]', { logRules: true })
);
check('lines without a rule prefix are never treated as sentences', processText('[A] [B]', { logRules: true }) === '[A] [B]');

check('definesLogEntries finds an r_logentry rule', definesLogEntries('<li>r_logentry->[a] [b].</li>'));
check('definesLogEntries finds an r_logentry rule with conditions', definesLogEntries('<li>r_logentry(p=0.5)->[a] [b].</li>'));
check('definesLogEntries finds the damage_source rules of the damage log', definesLogEntries('<li>damage_source->[source] [attacked]</li>'));
check('definesLogEntries ignores comments', !definesLogEntries('<!-- EN: <li>r_logentry->[a] [b].</li> --><li>name->[a] [b]</li>'));

const logXml = '<LanguageData><X.rulePack.rulesStrings><li>r_logentry->[INITIATOR_definite] [firedat] [RECIPIENT_definite] مع ص.</li><li>firedat->[verb] [adv]</li></X.rulePack.rulesStrings></LanguageData>';
const namerXml = '<LanguageData><Y.rulePack.rulesStrings><li>r_name->[first] [second]</li><li>first->اسم</li></Y.rulePack.rulesStrings></LanguageData>';
const unescape = (xml: string): string => xml.replace(/&gt;/g, '>');  // the XML serializer writes '>' as &gt;
const loggedLeaves = [...unescape(processXml(logXml)).matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
equals('processXml: placeholder-only rule of a log file is ordered', 'firedat->[adv] [verb]', loggedLeaves[1]);
check('processXml: placeholder-only rule of another file is untouched', unescape(processXml(namerXml)).includes('<li>r_name->[first] [second]</li>'));

// "adv-> بحماس" starts with a space that separates the chunk from the word before it: in visual order it is the last
// character of the chunk and must not be trimmed away (otherwise "حسين بحماس" is drawn as one word).
const spacedXml = '<LanguageData><X.rulePack.rulesStrings><li>r_logentry->[a] [b] مع ص.</li><li>adv-> بحماس</li><li>adv2-> [adv]</li></X.rulePack.rulesStrings></LanguageData>';
const spacedLeaves = [...unescape(processXml(spacedXml)).matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
check('processXml: the space after "->" of a log rule survives as a trailing space', spacedLeaves[1].endsWith(' ') && spacedLeaves[2] === 'adv2->[adv] ', JSON.stringify(spacedLeaves));
check('processXml: ordinary values are still trimmed', /<K>\S+<\/K>/.test(processXml('<LanguageData><K> بحماس </K></LanguageData>')));
check('processXml: a rule outside the log files is still trimmed', /<li>adv->\S+<\/li>/.test(unescape(processXml('<LanguageData><li>adv-> بحماس</li></LanguageData>'))));

// --- generated names: "[SylE][place_end]" -----------------------------------------------------------------------

// A name generator is made of pieces that expand into Arabic chunks already in visual order. The first syllable of the
// name has to come out on the right, so the pieces of the rule are written in the opposite order ("تيد" + "ان" must
// read "تيدان", not "انتيد"). Only rules whose pieces are all Arabic keywords, written directly against each other.
const arabicWords = new Set(['SylE', 'place_end', 'syl', 'end', 'firstName', 'Syl', 'End', 'a', 'b', 'c']);
const names = (text: string): string => processText(text, { arabicKeywords: arabicWords });

equals('name rule: two syllables change sides', 'PlaceOutlander->[place_end][SylE]', names('PlaceOutlander->[SylE][place_end]'));
equals('name rule: three pieces are reversed', 'x->[c][b][a]', names('x->[a][b][c]'));
equals('name rule: constraints of the rule are kept', 'townname(p=2)->[end][SylE]', names('townname(p=2)->[SylE][end]'));
equals('name rule: hyphen between syllables', 'name->[end][syl]-[syl]', names('name->[syl]-[syl][end]'));
equals('name rule: apostrophe between syllables', "name->[end][syl]'[syl]", names("name->[syl]'[syl][end]"));
equals('name rule: a spaced piece is reordered together with the glued ones', 'r_name->[End][Syl] [firstName]', names('r_name->[firstName] [Syl][End]'));
equals('name rule: second paragraph of a rule', 'desc->[b][a]\\n\\n.[c][b] [a]', names('desc->[a][b]\\n\\n[a] [b][c].'));
equals('name rule: without the keyword list nothing changes', 'PlaceOutlander->[SylE][place_end]', processText('PlaceOutlander->[SylE][place_end]'));
equals('name rule: pieces only separated by spaces keep their order', 'x->[a] [b]', names('x->[a] [b]'));
equals('name rule: an unknown piece keeps the rule as it is', 'x->[Digit][Digit]', names('x->[Digit][Digit]'));
equals('name rule: one unknown piece is enough to keep it', 'x->[SylE][PAWN_nameDef]', names('x->[SylE][PAWN_nameDef]'));
equals('name rule: Latin letters next to the pieces keep it', 'x->[a][b]x', names('x->[a][b]x'));
equals('name rule: numbers keep their order', 'x->{0}-{1}', names('x->{0}-{1}'));
equals('name rule: a hyphen between numbers is still not a name', 'x->[a]-{1}', names('x->[a]-{1}'));
equals('name rule: a single piece has nothing to reorder', 'x->[a]', names('x->[a]'));
equals('name rule: a line without a rule prefix is never a name', '[a][b]', names('[a][b]'));
equals('name rule: rules with Arabic letters are processed as before', processText('x->مرحبا [a][b]'), names('x->مرحبا [a][b]'));

// A name with Arabic letters of its own ("[hyphenPrefix]-[keyDeity]ية") has the same problem across its hyphen.
const suffixOnly = processText('x->ية');
equals('hyphen name with Arabic letters: pieces change sides', suffixOnly + '[b]-[a]', names('x->[a]-[b]ية'));
equals('hyphen name with Arabic letters: apostrophe too', suffixOnly + "[b]'[a]", names("x->[a]'[b]ية"));
equals('hyphen name with Arabic letters: without the keyword list as before', suffixOnly + '[a]-[b]', processText('x->[a]-[b]ية'));
equals('hyphen name with Arabic letters: unknown pieces keep the order', suffixOnly + '[Digit]-[Digit]', names('x->[Digit]-[Digit]ية'));
equals('hyphen name with Arabic letters: one unknown piece is enough', suffixOnly + '[a]-[PAWN_nameDef]', names('x->[a]-[PAWN_nameDef]ية'));

const namerKeywordXml = '<LanguageData><X.rulePack.rulesStrings><li>place->[SylE][place_end]</li><li>SylE->تيد</li><li>digits->[Digit][Digit]</li></X.rulePack.rulesStrings></LanguageData>';
const namerLeaves = (xml: string): string[] => [...unescape(xml).matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
equals('processXml: a name rule is reordered when the keyword list is given', 'place->[place_end][SylE]', namerLeaves(processXml(namerKeywordXml, arabicWords))[0]);
equals('processXml: ...and untouched without it', 'place->[SylE][place_end]', namerLeaves(processXml(namerKeywordXml))[0]);
equals('processXml: a rule with unknown pieces stays as written', 'digits->[Digit][Digit]', namerLeaves(processXml(namerKeywordXml, arabicWords))[2]);

check('definesNameRules: a file of nothing but name rules (no Arabic letter at all)', definesNameRules(namerKeywordXml, arabicWords));
check('definesNameRules: ignores comments', !definesNameRules('<LanguageData><!-- EN: <li>place->[SylE][place_end]</li> --></LanguageData>', arabicWords));
check('definesNameRules: a file without name rules', !definesNameRules('<LanguageData><li>digits->[Digit][Digit]</li><li>x->[a] [b]</li></LanguageData>', arabicWords));

// Which keywords expand into Arabic: more than half of the alternatives with an Arabic letter, or made of such keywords.
const alternatives = new Map<string, string[]>([
  ['SylE', ['تيد', 'أوم', 'سلين']],
  ['place_end', ['ان', 'ستان']],
  ['place', ['[SylE][place_end]', '[SylE]']],
  ['Digit', ['0', '1', '2']],
  ['digits', ['[Digit][Digit]']],
  ['mostlyLatin', ['abc', 'def', 'عربي']],
  ['withEmpty', ['', '', 'عربي']],
  ['empty', ['']],
  ['paragraphs', ['\\n\\nنص', '']],
  ['both', ['[paragraphs][paragraphs]']],
  ['plain', ['نص']],
]);
const arabicSet = arabicKeywordsOf(alternatives);
check('keywords: plain Arabic lists', arabicSet.has('SylE') && arabicSet.has('place_end'));
check('keywords: a rule of Arabic keywords is Arabic', arabicSet.has('place'));
check('keywords: numbers and rules of numbers are not Arabic', !arabicSet.has('Digit') && !arabicSet.has('digits'));
check('keywords: a mostly Latin keyword is not Arabic', !arabicSet.has('mostlyLatin'));
check('keywords: empty alternatives do not count', arabicSet.has('withEmpty') && !arabicSet.has('empty'));
const multilineSet = multilineKeywordsOf(alternatives);
check('keywords: a keyword with a line break is multi-line', multilineSet.has('paragraphs'));
check('keywords: ...and so is every rule that uses it', multilineSet.has('both'));
check('keywords: one-line keywords are not', !multilineSet.has('plain') && !multilineSet.has('SylE'));

// A name joiner ("maybeHyphen->-"), a piece only the game can fill in and a {replace:} directive.
const joinerAlternatives = new Map<string, string[]>([
  ['SylE', ['تيد', 'أوم']],
  ['maybeHyphen', ['', '-', '']],
  ['connector', ["'", '-']],
  ['bookCompound', ['[SylE][connector][SylE]', '[SylE][SylE]']],
  ['storyname', ['[PAWN_nameFull]', 'الكاتب [SylE]']],
  ['mapish', ['{replace: |F|خريطة; "|M|"-"{1} مُعلّق"}']],
  ['usesMapish', ['[mapish] [SylE]']],
]);
const joinerSet = arabicKeywordsOf(joinerAlternatives);
check('keywords: a joiner keyword (hyphen / apostrophe only) is a name piece', joinerSet.has('maybeHyphen') && joinerSet.has('connector'));
check('keywords: ...so a rule that uses it is Arabic too', joinerSet.has('bookCompound'));
check('keywords: a pawn name does not decide the language of a keyword', joinerSet.has('storyname'));
check('keywords: ...but another piece that only the game fills in does', !arabicKeywordsOf(new Map([['x', ['[genePrefix]', 'عربي']]])).has('x'));
const replacedSet = replaceKeywordsOf(joinerAlternatives);
check('keywords: a keyword with a {replace:} directive is found', replacedSet.has('mapish'));
check('keywords: ...and so is every rule that uses it', replacedSet.has('usesMapish'));
check('keywords: other keywords are not', !replacedSet.has('SylE') && !replacedSet.has('connector'));

const joinerWords = new Set(['a', 'b', 'maybeHyphen']);
equals('name with a joiner keyword: pieces change sides', 'x->[b][maybeHyphen][a]', processText('x->[a][maybeHyphen][b]', { arabicKeywords: joinerWords }));

// A sentence of pieces with punctuation between them is written in reading order: it is reordered; plain spaces are not.
const phraseWords = new Set(['intro', 'story', 'subtitle']);
const phrase = (text: string): string => processText(text, { arabicKeywords: phraseWords });
equals('punctuated phrase: sentences change sides', 'x->.[story] .[intro]', phrase('x->[intro]. [story].'));
equals('punctuated phrase: a colon too', 'x->[subtitle] :[intro]', phrase('x->[intro]: [subtitle]'));
equals('punctuated phrase: pieces written against each other stay against each other', 'x->.[story][subtitle] .[intro]', phrase('x->[intro]. [subtitle][story].'));
equals('punctuated phrase: only spaces between the pieces keeps the order as written', 'x->[intro] [story]', phrase('x->[intro] [story]'));
equals('punctuated phrase: an unknown piece keeps the rule as written', 'x->[intro]. [PAWN_nameDef].', phrase('x->[intro]. [PAWN_nameDef].'));
equals('punctuated phrase: text of its own keeps the rule as written', 'x->[intro]. {0}', phrase('x->[intro]. {0}'));
equals('punctuated phrase: a lone sentence has its full stop moved to the end', 'x->.[intro]', phrase('x->[intro].'));
equals('punctuated phrase: a lone piece without punctuation is not a phrase', 'x->[intro]', phrase('x->[intro]'));
equals('punctuated phrase: a rule that starts with its punctuation is already in drawn order', 'x->. [intro]', phrase('x->. [intro]'));
equals('punctuated phrase: ".[b] .[a]" is already in drawn order', 'x->.[story] .[intro]', phrase('x->.[story] .[intro]'));
equals('punctuated phrase: spaces between the pieces and a full stop at the end keep the order', 'x->[intro] [story].', phrase('x->[intro] [story].'));
equals('punctuated phrase: without the keyword list as before', 'x->[intro]. [story].', processText('x->[intro]. [story].'));

// --- result ----------------------------------------------------------------------------------------------

console.log(`Passed: ${passed}`);
if (failures.length > 0) {
  console.log(`Failed: ${failures.length}`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('All pipeline tests passed.');
