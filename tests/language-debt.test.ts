import { expect, it } from "vitest";
import { additions, languageDebt } from "../scripts/languageDebt";

// The language sweep's old findings can only shrink. Replacing one blank with another is growth too.
it("accounts for each occurrence of two catalog blanks independently", () => {
  const sites = (count: number, records: number) => [
    ...Array<string>(count).fill("settingsUsageRecordsOf count: String(reported)"),
    ...Array<string>(records).fill("settingsUsageRecordsOf records: String(amount.records)"),
  ];
  for (let a = 0; a <= 3; a++)
    for (let b = 0; b <= 3; b++)
      for (let c = 0; c <= 3; c++)
        for (let d = 0; d <= 3; d++) {
          const base = { settings: sites(a, b) };
          const now = { settings: sites(c, d) };
          expect(additions(base, now)).toHaveLength(Math.max(0, c - a) + Math.max(0, d - b));
          const check = languageDebt(base);
          for (const site of now.settings) check.report(site, 420, "format the blank");
          expect(check.finish()).toHaveLength(Math.abs(c - a) + Math.abs(d - b));
        }
});
