using System;

namespace ArabicLanguageWorker
{
    /// <summary>
    /// Which plural category a number selects in Arabic.
    /// </summary>
    public enum PluralSlot
    {
        /// <summary>No plural should be produced (count of one, or an unusable count).</summary>
        None,
        /// <summary>Singular form: count 1, and 11+ (tamyiz).</summary>
        Singular,
        /// <summary>Dual form: count 2 (and compounds ending in 2).</summary>
        Dual,
        /// <summary>Plural form: 3-10 (and compounds ending in 3-10), and unknown counts.</summary>
        Plural,
    }

    /// <summary>
    /// Grammatical gender as used by Arabic plural selection. Mirrors Verse.Gender without depending on Verse,
    /// so this file can be compiled and unit tested outside RimWorld.
    /// </summary>
    public enum FormGender
    {
        None,
        Male,
        Female,
    }

    /// <summary>
    /// Pure Arabic rules used by <see cref="LanguageWorker_Arabic"/>. Nothing here touches RimWorld types or
    /// builds new Arabic strings: every function is a decision, never a text transformation.
    ///
    /// Why decisions only: the shipped translation is already shaped (presentation forms) and reordered into
    /// visual order by Scripts/process.ts. Any Arabic text built at runtime (suffixes, concatenation, ligature
    /// joining) would not join correctly and would be drawn in the wrong order. The only Arabic text this
    /// worker may return is a form that was stored in a WordInfo table, i.e. shaped by the same build step
    /// as the labels it replaces.
    /// </summary>
    public static class ArabicGrammar
    {
        /// <summary>
        /// Arabic script ranges: base block, Supplement, Extended-A and the two Presentation Forms blocks
        /// (the shipped text uses Presentation Forms-B, e.g. U+FE8E, because it is pre-shaped).
        /// </summary>
        private static readonly int[][] ArabicRanges =
        {
            new[] { 0x0600, 0x06FF }, // Arabic
            new[] { 0x0750, 0x077F }, // Arabic Supplement
            new[] { 0x08A0, 0x08FF }, // Arabic Extended-A
            new[] { 0xFB50, 0xFDFF }, // Arabic Presentation Forms-A
            new[] { 0xFE70, 0xFEFF }, // Arabic Presentation Forms-B
        };

        /// <summary>True when the text contains at least one Arabic letter (any script variant).</summary>
        public static bool ContainsArabic(string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return false;
            }
            for (int i = 0; i < text.Length; i++)
            {
                if (IsArabicChar(text[i]))
                {
                    return true;
                }
            }
            return false;
        }

        public static bool IsArabicChar(char c)
        {
            int code = c;
            for (int i = 0; i < ArabicRanges.Length; i++)
            {
                if (code >= ArabicRanges[i][0] && code <= ArabicRanges[i][1])
                {
                    return true;
                }
            }
            return false;
        }

        /// <summary>
        /// Arabic number agreement for a count that RimWorld hands to Pluralize.
        ///
        /// count &lt; 0 means "RimWorld did not tell us a number" (the default of LanguageWorker.Pluralize).
        /// There is no way to pick dual/singular without a number, so the safest choice is the plain plural,
        /// which is what the translation templates that call Pluralize expect.
        ///
        /// Agreement follows the last number group, which is what Arabic does for compounds:
        ///   0            -> plural        (لا كتب / 0 كتب)
        ///   1            -> singular      (no plural needed)
        ///   2            -> dual          (كتابان)
        ///   3-10         -> plural        (كتب)
        ///   11-99        -> singular      (tamyiz: 15 كتابا)
        ///   100, 200...  -> singular      (مئة كتاب)
        ///   103, 102     -> plural / dual (مئة وثلاثة كتب / مئة وكتابان)
        /// </summary>
        public static PluralSlot ChooseSlot(int count)
        {
            if (count < 0)
            {
                return PluralSlot.Plural;
            }
            if (count == 0)
            {
                return PluralSlot.Plural;
            }
            if (count == 1)
            {
                return PluralSlot.Singular;
            }
            if (count == 2)
            {
                return PluralSlot.Dual;
            }

            // Exact hundreds / thousands: singular (مئة كتاب, ألف كتاب).
            if (count % 100 == 0)
            {
                return PluralSlot.Singular;
            }

            // Otherwise the last two digits decide (101 -> 1, 102 -> 2, 103-110 -> 3-10, 111+ -> tamyiz).
            int tail = count % 100;
            if (tail == 1)
            {
                return PluralSlot.Singular;
            }
            if (tail == 2)
            {
                return PluralSlot.Dual;
            }
            if (tail >= 3 && tail <= 10)
            {
                return PluralSlot.Plural;
            }
            return PluralSlot.Singular;
        }

        /// <summary>
        /// Index of the form to use inside a WordInfo row.
        ///
        /// RimWorld keeps the key itself at index 0 (LanguageWordInfo.RegisterLut stores the whole split line),
        /// so the first translated form is index 1. Our row convention is:
        ///     key ; common form ; masculine form ; feminine form
        /// The two gendered forms are optional; when a row has only the common form it is used for every gender.
        /// </summary>
        /// <param name="fieldCount">Number of fields in the row, including the key.</param>
        /// <returns>The index to read, or -1 when the row has no form at all.</returns>
        public static int FormIndex(FormGender gender, int fieldCount)
        {
            if (fieldCount < 2)
            {
                return -1;
            }
            switch (gender)
            {
                case FormGender.Female:
                    return fieldCount >= 4 ? 3 : 1;
                case FormGender.Male:
                    return fieldCount >= 3 ? 2 : 1;
                default:
                    return 1;
            }
        }

        /// <summary>
        /// Key normalization matching LanguageWordInfo.RegisterLut: keys are stored lower-cased. Arabic has no
        /// case, so this only matters for Latin text that ends up in a table by accident. Whitespace is trimmed
        /// because RimWorld trims every field of a table line.
        /// </summary>
        public static string NormalizeKey(string key)
        {
            return key == null ? null : key.Trim().ToLowerInvariant();
        }
    }
}
