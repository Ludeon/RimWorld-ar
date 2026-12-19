// Where the Core + DLC translation packs live.
//
// Like the other RimWorld translation repos (RimWorld-de, RimWorld-ru, ...), the packs sit in the repo root, one folder
// per pack, named like the folder of the game they are installed into, and the pack folder IS the language folder of
// that pack (there is no Languages/Arabic/ level inside it):
//
//   Core/       LanguageInfo.xml, LangIcon.png, DefInjected/, Keyed/, Strings/, WordInfo/  ->  RimWorld/Data/Core/Languages/Arabic/
//   Royalty/    DefInjected/, Keyed/, WordInfo/                                            ->  RimWorld/Data/Royalty/Languages/Arabic/
//   ...
//
// Data.zip (built by build.ts) already has the game's layout: Data/Core/Languages/Arabic/..., Data/Royalty/Languages/Arabic/...
//
// A pack is a folder of the repo root that has a Keyed/ or a DefInjected/ folder (every pack has both or one of them).
// Everything else in the root (Mods/, Scripts/, LanguageWorker_Arabic/, Images/, ...) is not a pack.
// Scripts/check.ts is run by Node directly and keeps its own copy of this rule, so keep the two in sync.

import * as fs from 'fs';
import * as path from 'path';

/** The name of the language folder in the game: RimWorld/Data/<pack>/Languages/<LANGUAGE_FOLDER>. */
export const LANGUAGE_FOLDER = 'Arabic';

// Folders of the root that can never be a pack (a safety net: they have no Keyed/ or DefInjected/ folder anyway).
const NOT_PACKS = new Set(['node_modules', 'dist', 'dist-ts', 'Mods', 'Scripts', 'Images', 'LanguageWorker_Arabic']);

/** The names of the pack folders in `root`: Core first, then the DLCs in alphabetical order. */
export function findPacks(root: string): string[] {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith('.') && !NOT_PACKS.has(e.name)
      && (fs.existsSync(path.join(root, e.name, 'Keyed')) || fs.existsSync(path.join(root, e.name, 'DefInjected'))))
    .map(e => e.name)
    .sort((a, b) => (a === 'Core' ? -1 : b === 'Core' ? 1 : a.localeCompare(b)));
}
