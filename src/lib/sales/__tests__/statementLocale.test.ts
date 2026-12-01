import { describe, it, expect } from "vitest";
import { COUNTRY_LOCALIZATIONS } from "@/data/countryLocalizations";
import {
  defaultStatementLanguage,
  getStatementLabels,
  statementFormatter,
  supportedStatementCountries,
  taxIdLabel,
  STATEMENT_LANGUAGES,
} from "@/lib/sales/statementLocale";

// WinAnsi / Latin-1: what jsPDF's built-in Helvetica can draw.
const pdfDrawable = (s: string) => [...s].every((ch) => ch.charCodeAt(0) <= 0xff || "€–—‘’“”•…".includes(ch));

describe("statement localisation covers every localized country", () => {
  const countries = supportedStatementCountries();

  it("includes all countries in COUNTRY_LOCALIZATIONS", () => {
    expect(countries.length).toBe(Object.keys(COUNTRY_LOCALIZATIONS).length);
    expect(countries.length).toBeGreaterThanOrEqual(67);
  });

  it.each(Object.values(COUNTRY_LOCALIZATIONS).map((c) => [c.code, c.currency]))(
    "%s: PDF money, numbers, dates and tax label use only drawable characters",
    (code, currency) => {
      const f = statementFormatter(code, currency, { forPdf: true });
      const samples = [f.money(1234567.891), f.money(-250), f.number(98765.4), f.date("2026-11-30"), taxIdLabel(code, true)];
      for (const s of samples) expect(pdfDrawable(s), `${code}: "${s}"`).toBe(true);
      expect(f.money(1234567.891)).toContain(currency);
      expect(f.date("2026-11-30")).toMatch(/2026/);
      expect(f.date("2026-11-30")).toMatch(/30/);
      expect(taxIdLabel(code)).not.toBe("");
    },
  );

  it("labels are complete in every language", () => {
    const keys = Object.keys(getStatementLabels("en"));
    for (const { code } of STATEMENT_LANGUAGES) {
      const l = getStatementLabels(code);
      for (const k of keys) expect((l as unknown as Record<string, string>)[k], `${code}.${k}`).toBeTruthy();
      for (const v of Object.values(l)) expect(pdfDrawable(v), `${code}: ${v}`).toBe(true);
    }
  });
});

describe("country specifics", () => {
  it("formats Nigerian statements in naira with TIN", () => {
    const f = statementFormatter("NG", "NGN", { forPdf: true });
    expect(f.money(1500000)).toBe("NGN 1,500,000.00");
    expect(f.date("2026-11-30")).toBe("30/11/2026");
    expect(taxIdLabel("NG")).toBe("TIN");
    expect(getStatementLabels("en", "NG").title).toBe("Statement of Account");
  });
  it("uses Customer Statement and GST/HST for Canada", () => {
    expect(getStatementLabels("en", "CA").title).toBe("Customer Statement");
    expect(taxIdLabel("CA")).toBe("GST/HST No.");
  });
  it("picks the country's language by default", () => {
    expect(defaultStatementLanguage("FR")).toBe("fr");
    expect(defaultStatementLanguage("MX")).toBe("es");
    expect(defaultStatementLanguage("BR")).toBe("pt");
    expect(defaultStatementLanguage("NG")).toBe("en");
    expect(defaultStatementLanguage("JP")).toBe("en");
  });
  it("keeps Latin digits and the Gregorian calendar for Arabic locales in PDFs", () => {
    const f = statementFormatter("SA", "SAR", { forPdf: true });
    expect(f.date("2026-11-30")).toMatch(/30.11.2026|2026.11.30/);
    expect(f.money(10)).toMatch(/10[.,]00/);
  });
  it("uses the currency symbol on screen", () => {
    expect(statementFormatter("NG", "NGN").money(10)).toContain("₦");
  });
});

import { toE164 } from "@/lib/sales/statementLocale";
describe("toE164", () => {
  it.each([
    ["0803 555 0101", "NG", "+2348035550101"],
    ["+234 803 555 0101", "NG", "+2348035550101"],
    ["2348035550101", "NG", "+2348035550101"],
    ["(416) 555-0199", "CA", "+14165550199"],
    ["07700 900123", "GB", "+447700900123"],
    ["0044 7700 900123", "GB", "+447700900123"],
    ["0712 345678", "KE", "+254712345678"],
    ["123", "NG", null],
    [null, "NG", null],
  ])("%s (%s) → %s", (input, cc, expected) => {
    expect(toE164(input as string | null, cc)).toBe(expected);
  });
});
