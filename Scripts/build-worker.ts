// Builds ArabicLanguageWorker.dll and installs it into the ArabicSupport mod, for every version folder.
//
// Why this exists: Mods/ArabicSupport is a copy of the ArabicSupport mod, so it gets replaced wholesale when a
// new ArabicSupport version is uploaded. The worker DLL lives inside that folder, so it disappears with it and
// nothing in the translation build would notice - the language would then fail to load in game.
//
// This script is wired as npm "prebuild", so `npm run build` always rebuilds the worker first:
//   npm run build:worker     build + install the DLL (needs the .NET SDK)
//   npm run build            prebuild runs build:worker, then builds the translation
//
// Without the .NET SDK it keeps the DLLs that are already in the mod (and says so), so a translation-only
// build still works on a machine that cannot compile C#. Scripts/build.ts then refuses to package a language
// that declares a worker whose DLL is missing.

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const PROJECT_DIR = path.join(ROOT, 'LanguageWorker_Arabic');
const VERSIONS = ['1.6', '1.7'];
const DLL_TARGETS = VERSIONS.map((v) =>
  path.join(ROOT, 'Mods', 'ArabicSupport', v, 'Assemblies', 'ArabicLanguageWorker.dll')
);

const isWindows = process.platform === 'win32';

/** `dotnet` from DOTNET_ROOT, a user-local install, or PATH; null when none of them runs. */
function findDotnet(): string | null {
  const candidates: string[] = [];
  if (process.env.DOTNET_ROOT) {
    candidates.push(path.join(process.env.DOTNET_ROOT, isWindows ? 'dotnet.exe' : 'dotnet'));
  }
  const home = process.env.HOME ?? process.env.USERPROFILE;
  if (home) {
    candidates.push(path.join(home, '.dotnet', isWindows ? 'dotnet.exe' : 'dotnet'));
    candidates.push(path.join(home, '.dotnet', 'dotnet'));
  }
  candidates.push(isWindows ? 'dotnet.exe' : 'dotnet');

  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf-8' });
    if (probe.status === 0) {
      return candidate;
    }
  }
  return null;
}

function existingTargets(): string[] {
  return DLL_TARGETS.filter((dll) => fs.existsSync(dll));
}

function fail(message: string): never {
  console.error(`\n❌ ${message}\n`);
  process.exit(1);
}

function main(): void {
  if (!fs.existsSync(path.join(PROJECT_DIR, 'ArabicLanguageWorker.csproj'))) {
    fail(`LanguageWorker_Arabic/ArabicLanguageWorker.csproj was not found (looked in ${PROJECT_DIR}).`);
  }

  const dotnet = findDotnet();
  const present = existingTargets();

  if (!dotnet) {
    if (present.length === DLL_TARGETS.length) {
      console.warn(
        '\n[worker] .NET SDK not found - keeping the ArabicLanguageWorker.dll files that are already in the mod.\n' +
        '[worker] They are not rebuilt, so rebuild them on a machine with the SDK after changing LanguageWorker_Arabic/.\n' +
        '[worker] Install the SDK from https://dotnet.microsoft.com/download if you want the build to do it here.\n'
      );
      return;
    }
    fail(
      'ArabicLanguageWorker.dll is missing and the .NET SDK was not found, so it cannot be rebuilt.\n' +
      `  Missing: ${DLL_TARGETS.filter((dll) => !fs.existsSync(dll)).map((dll) => path.relative(ROOT, dll)).join(', ')}\n` +
      '  Install the .NET SDK 10 or newer (https://dotnet.microsoft.com/download), then run "npm run build" again.'
    );
  }

  console.log(`\n[worker] Building ArabicLanguageWorker with ${dotnet}`);
  const build = spawnSync(dotnet, ['build', 'ArabicLanguageWorker.csproj', '-c', 'Release'], {
    cwd: PROJECT_DIR,
    stdio: 'inherit',
  });
  if (build.status !== 0) {
    fail('dotnet build failed - the worker DLLs were not updated (see the output above).');
  }

  // The csproj copies the DLL into both version folders; verify it actually happened instead of trusting it.
  const missing = DLL_TARGETS.filter((dll) => !fs.existsSync(dll));
  if (missing.length > 0) {
    fail(
      'The build succeeded but the DLL was not installed into the mod:\n' +
      missing.map((dll) => `  ${path.relative(ROOT, dll)}`).join('\n')
    );
  }

  const [first, ...rest] = DLL_TARGETS.map((dll) => fs.readFileSync(dll));
  for (const other of rest) {
    if (!first.equals(other)) {
      fail('The DLLs in the version folders differ - one of them was not updated. Run the build again.');
    }
  }

  console.log(`[worker] ArabicLanguageWorker.dll installed in ${VERSIONS.join(' and ')} (${first.length} bytes)`);
}

try {
  main();
} catch (err: any) {
  fail(err?.message ?? String(err));
}
