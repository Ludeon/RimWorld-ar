using System;
using System.Collections.Generic;
using ArabicLanguageWorker;
using Verse;

// Declared in the global namespace on purpose, like the game's own LanguageWorker_Russian / LanguageWorker_English:
// that is what lets LanguageInfo.xml name it with the short <languageWorkerClass>LanguageWorker_Arabic</languageWorkerClass>.
// RimWorld cannot resolve a short class name that lives inside a namespace, so do not wrap this class in one.
/// <summary>
/// Arabic language worker for RimWorld (1.5 / 1.6 / 1.7).
///
/// Scope: this worker only does what the translation files cannot do themselves - deriving a plural or dual
/// form at runtime. Everything else is deliberately left alone, because the Arabic Support mod and the
/// translation already cover it:
///
///   * letter joining, bidi reordering, fonts, line wrapping   -> Mods/ArabicSupport (runtime + build)
///   * definite / indefinite article (الـ)                     -> Keyed/Grammar.xml (DefiniteForm)
///   * case endings, gender of arbitrary things                -> not modelled; translation authors the text
///
/// Two rules make this safe in a repository whose text is pre-shaped:
///   1. Never build Arabic text. Only return a form that came out of a WordInfo table, which the build
///      shaped exactly like the labels it is used with.
///   2. Never fall through to a Latin suffix rule. English "s" on an Arabic label is the bug this worker
///      exists to fix, so an unknown word is returned unchanged instead.
/// </summary>
public class LanguageWorker_Arabic : LanguageWorker
{
    /// <summary>
    /// Returns the plural form of an Arabic label for a given count, using the WordInfo tables:
    ///   WordInfo/Dual.txt     count 2
    ///   WordInfo/Plural.txt   3-10, and counts RimWorld does not specify
    /// Counts of 11+ take the singular (tamyiz), so no table lookup is needed for them.
    /// Non-Arabic text (untranslated mod content) is left to the base worker.
    /// An Arabic word without a table entry is returned unchanged: Arabic has no suffix rule, and appending
    /// a Latin "s" is exactly the bug this worker fixes.
    /// </summary>
    public override string Pluralize(string str, Gender gender, int count = -1)
    {
        if (str.NullOrEmpty())
        {
            return str;
        }
        if (!ArabicGrammar.ContainsArabic(str))
        {
            return base.Pluralize(str, gender, count);
        }
        return TryLookupPluralForm(str, gender, out string plural, count) ? plural : str;
    }

    /// <summary>
    /// True only when a table actually supplied a form. RimWorld's base implementation uses this to decide
    /// whether a word has a plural; singular counts (1, and 11+ tamyiz) deliberately report no plural form,
    /// and <see cref="Pluralize"/> then keeps the word as it is.
    /// </summary>
    public override bool TryLookupPluralForm(string str, Gender gender, out string plural, int count = -1)
    {
        plural = null;
        if (str.NullOrEmpty())
        {
            return false;
        }
        if (!ArabicGrammar.ContainsArabic(str))
        {
            return base.TryLookupPluralForm(str, gender, out plural, count);
        }

        switch (ArabicGrammar.ChooseSlot(count))
        {
            case PluralSlot.Dual:
                if (TryLookupForm("Dual", str, gender, out plural))
                {
                    return true;
                }
                // No dual recorded for this word: the plural is closer than the singular.
                return TryLookupForm("Plural", str, gender, out plural);

            case PluralSlot.Plural:
                return TryLookupForm("Plural", str, gender, out plural);

            default:
                // Singular counts never take a plural form.
                return false;
        }
    }

    /// <summary>
    /// Looks one Arabic word or phrase up in a WordInfo table and picks the form for the gender.
    ///
    /// The lookup is exact: Arabic plurals are lexical (broken plurals), so there is no suffix rule and no
    /// safe way to pluralize "label (quality)" by trimming the parenthesis - the pieces could not be joined
    /// again without breaking the shaping of the shipped text. Words without a table entry simply keep their
    /// singular form, which is grammatically valid Arabic for every count, just less specific.
    /// </summary>
    private static bool TryLookupForm(string tableName, string word, Gender gender, out string form)
    {
        form = null;
        try
        {
            LanguageWordInfo wordInfo = LanguageDatabase.activeLanguage?.WordInfo;
            if (wordInfo == null)
            {
                return false;
            }

            // LanguageWordInfo.GetLookupTable registers the table on first use by scanning every loaded
            // language folder for WordInfo/<name>.txt, so a new table file needs no code change here.
            Dictionary<string, string[]> table = wordInfo.GetLookupTable(tableName);
            if (table == null)
            {
                return false;
            }

            string key = ArabicGrammar.NormalizeKey(word);
            if (key.NullOrEmpty() || !table.TryGetValue(key, out string[] row) || row == null)
            {
                return false;
            }

            int index = ArabicGrammar.FormIndex(ToFormGender(gender), row.Length);
            if (index < 1 || index >= row.Length || row[index].NullOrEmpty())
            {
                return false;
            }

            form = row[index];
            return true;
        }
        catch (Exception e)
        {
            // A language worker runs during UI drawing; never let a lookup take the game down.
            Log.WarningOnce($"[Arabic LanguageWorker] Lookup failed in table '{tableName}' for '{word}': {e.Message}", tableName.GetHashCode() ^ word.GetHashCode());
            return false;
        }
    }

    private static FormGender ToFormGender(Gender gender)
    {
        switch (gender)
        {
            case Gender.Male:
                return FormGender.Male;
            case Gender.Female:
                return FormGender.Female;
            default:
                return FormGender.None;
        }
    }
}
