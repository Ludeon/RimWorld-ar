using System;
using System.Collections.Generic;

namespace ArabicLanguageWorker.Tests
{
    /// <summary>
    /// Dependency-free test runner for the pure Arabic grammar rules. Exit code 0 = all passed.
    /// Run with: dotnet run --project LanguageWorker_Arabic/tests
    /// </summary>
    internal static class Program
    {
        private static int passed;
        private static readonly List<string> failures = new List<string>();

        private static void Check(string name, bool condition, string detail = null)
        {
            if (condition)
            {
                passed++;
                return;
            }
            failures.Add(detail == null ? name : $"{name} ({detail})");
        }

        private static void CheckEquals<T>(string name, T expected, T actual)
        {
            Check(name, EqualityComparer<T>.Default.Equals(expected, actual), $"expected {expected}, got {actual}");
        }

        private static int Main()
        {
            ScriptDetection();
            NumberAgreement();
            FormSelection();
            KeyNormalization();

            Console.WriteLine($"Passed: {passed}");
            if (failures.Count == 0)
            {
                Console.WriteLine("All Arabic grammar tests passed.");
                return 0;
            }
            Console.WriteLine($"Failed: {failures.Count}");
            foreach (string failure in failures)
            {
                Console.WriteLine($"  - {failure}");
            }
            return 1;
        }

        private static void ScriptDetection()
        {
            Check("plain Arabic is detected", ArabicGrammar.ContainsArabic("دواء"));
            Check("presentation forms are detected",
                ArabicGrammar.ContainsArabic("\uFEA9\uFEEE"), "U+FEA9 U+FEEE");
            Check("mixed Arabic and Latin is detected", ArabicGrammar.ContainsArabic("دواء MkII"));
            Check("Arabic Supplement is detected", ArabicGrammar.ContainsArabic("\u0750"));
            Check("Latin is not Arabic", !ArabicGrammar.ContainsArabic("medicine"));
            Check("digits are not Arabic", !ArabicGrammar.ContainsArabic("15"));
            Check("empty is not Arabic", !ArabicGrammar.ContainsArabic(""));
            Check("null is not Arabic", !ArabicGrammar.ContainsArabic(null));
            Check("punctuation is not Arabic", !ArabicGrammar.ContainsArabic("(x)"));
        }

        private static void NumberAgreement()
        {
            // Unknown count: best-effort plural, never a Latin suffix.
            CheckEquals("count -1 -> plural", PluralSlot.Plural, ArabicGrammar.ChooseSlot(-1));

            // 0 takes the plural (لا كتب).
            CheckEquals("count 0 -> plural", PluralSlot.Plural, ArabicGrammar.ChooseSlot(0));
            CheckEquals("count 1 -> singular", PluralSlot.Singular, ArabicGrammar.ChooseSlot(1));
            CheckEquals("count 2 -> dual", PluralSlot.Dual, ArabicGrammar.ChooseSlot(2));

            // 3-10 -> plural.
            for (int n = 3; n <= 10; n++)
            {
                CheckEquals($"count {n} -> plural", PluralSlot.Plural, ArabicGrammar.ChooseSlot(n));
            }

            // 11-99 -> singular (tamyiz): 15 كتابا.
            foreach (int n in new[] { 11, 12, 15, 20, 40, 99 })
            {
                CheckEquals($"count {n} -> singular (tamyiz)", PluralSlot.Singular, ArabicGrammar.ChooseSlot(n));
            }

            // Exact hundreds and thousands -> singular (مئة كتاب, ألف كتاب).
            foreach (int n in new[] { 100, 200, 300, 1000 })
            {
                CheckEquals($"count {n} -> singular", PluralSlot.Singular, ArabicGrammar.ChooseSlot(n));
            }

            // Compounds follow the last group.
            CheckEquals("count 101 -> singular", PluralSlot.Singular, ArabicGrammar.ChooseSlot(101));
            CheckEquals("count 102 -> dual", PluralSlot.Dual, ArabicGrammar.ChooseSlot(102));
            CheckEquals("count 103 -> plural", PluralSlot.Plural, ArabicGrammar.ChooseSlot(103));
            CheckEquals("count 110 -> plural", PluralSlot.Plural, ArabicGrammar.ChooseSlot(110));
            CheckEquals("count 111 -> singular", PluralSlot.Singular, ArabicGrammar.ChooseSlot(111));
            CheckEquals("count 202 -> dual", PluralSlot.Dual, ArabicGrammar.ChooseSlot(202));
            CheckEquals("count 1005 -> plural", PluralSlot.Plural, ArabicGrammar.ChooseSlot(1005));
        }

        private static void FormSelection()
        {
            // A row with only the key has no form at all.
            CheckEquals("key-only row has no form", -1, ArabicGrammar.FormIndex(FormGender.None, 1));
            CheckEquals("key-only row has no form (male)", -1, ArabicGrammar.FormIndex(FormGender.Male, 1));

            // "key; plural" - one form, used for every gender.
            CheckEquals("2 fields, no gender -> first form", 1, ArabicGrammar.FormIndex(FormGender.None, 2));
            CheckEquals("2 fields, male -> first form", 1, ArabicGrammar.FormIndex(FormGender.Male, 2));
            CheckEquals("2 fields, female -> first form", 1, ArabicGrammar.FormIndex(FormGender.Female, 2));

            // "key; plural; masculine" - feminine falls back to the common form.
            CheckEquals("3 fields, no gender", 1, ArabicGrammar.FormIndex(FormGender.None, 3));
            CheckEquals("3 fields, male", 2, ArabicGrammar.FormIndex(FormGender.Male, 3));
            CheckEquals("3 fields, female falls back", 1, ArabicGrammar.FormIndex(FormGender.Female, 3));

            // "key; plural; masculine; feminine" - all three available.
            CheckEquals("4 fields, no gender", 1, ArabicGrammar.FormIndex(FormGender.None, 4));
            CheckEquals("4 fields, male", 2, ArabicGrammar.FormIndex(FormGender.Male, 4));
            CheckEquals("4 fields, female", 3, ArabicGrammar.FormIndex(FormGender.Female, 4));
        }

        private static void KeyNormalization()
        {
            CheckEquals("whitespace is trimmed", "دواء", ArabicGrammar.NormalizeKey("  دواء  "));
            CheckEquals("Latin is lower-cased to match the table", "medicine", ArabicGrammar.NormalizeKey("Medicine"));
            CheckEquals("Arabic is unchanged", "أدوية", ArabicGrammar.NormalizeKey("أدوية"));
            CheckEquals("null stays null", null, ArabicGrammar.NormalizeKey(null));
        }
    }
}
