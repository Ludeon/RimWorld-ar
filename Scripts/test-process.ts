// Tests for the build-time text pipeline, in particular the WordInfo table handling.
//
// The shipped translation is shaped (Arabic presentation forms) and reordered into visual order by
// Scripts/process.ts. That is right for ordinary strings, but a WordInfo line is `key; value`: reversing the
// whole line would move the value in front of the key and disable the table. These tests pin that behaviour
// down so a future change to process.ts cannot silently break the language worker's lookup data.
//
// Run: npm run test:process

import { processText, processWordInfoText, isWordInfoFile, processXml, definesLogEntries } from './process';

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

// --- result ----------------------------------------------------------------------------------------------

console.log(`Passed: ${passed}`);
if (failures.length > 0) {
  console.log(`Failed: ${failures.length}`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('All pipeline tests passed.');
