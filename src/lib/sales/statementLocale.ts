/**
 * Localisation for customer statements: wording, tax-ID labels, and number
 * and date formats for every country in COUNTRY_LOCALIZATIONS.
 *
 * PDFs use jsPDF's built-in Helvetica, which only covers Latin characters,
 * so PDF strings are made "PDF-safe": Latin digits, Gregorian dates, ISO
 * currency codes instead of symbols like ₦ or ₹, and plain spaces instead of
 * the narrow no-break spaces some locales use as thousands separators.
 */
import { COUNTRY_LOCALIZATIONS, getLocaleForCountry } from "@/data/countryLocalizations";

export type StatementLanguage = "en" | "fr" | "es" | "pt" | "de" | "it" | "nl";

export const STATEMENT_LANGUAGES: { code: StatementLanguage; label: string }[] = [
  { code: "en", label: "English" },
  { code: "fr", label: "Français" },
  { code: "es", label: "Español" },
  { code: "pt", label: "Português" },
  { code: "de", label: "Deutsch" },
  { code: "it", label: "Italiano" },
  { code: "nl", label: "Nederlands" },
];

export interface StatementLabels {
  title: string;
  statementDate: string;
  period: string;
  to: string;
  from: string;
  billTo: string;
  accountSummary: string;
  openingBalance: string;
  invoicesIssued: string;
  paymentsReceived: string;
  creditsIssued: string;
  closingBalance: string;
  amountDue: string;
  overdue: string;
  date: string;
  type: string;
  reference: string;
  details: string;
  dueDate: string;
  charges: string;
  credits: string;
  balance: string;
  invoice: string;
  payment: string;
  onlinePayment: string;
  creditNote: string;
  balanceForward: string;
  openItemsTitle: string;
  invoiceNo: string;
  invoiceDate: string;
  amount: string;
  paid: string;
  outstanding: string;
  daysOverdue: string;
  aging: string;
  current: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  unapplied: string;
  total: string;
  currency: string;
  page: string;
  of: string;
  noActivity: string;
  footer: string;
  remittance: string;
  customerAccount: string;
  forInvoice: string;
  asAt: string;
  dear: string;
  emailIntro: string;
  regards: string;
}

const EN: StatementLabels = {
  title: "Statement of Account",
  statementDate: "Statement date",
  period: "Period",
  to: "to",
  from: "From",
  billTo: "Statement to",
  accountSummary: "Account summary",
  openingBalance: "Opening balance",
  invoicesIssued: "Invoices issued",
  paymentsReceived: "Payments received",
  creditsIssued: "Credit notes",
  closingBalance: "Closing balance",
  amountDue: "Amount due",
  overdue: "Overdue",
  date: "Date",
  type: "Type",
  reference: "Reference",
  details: "Details",
  dueDate: "Due date",
  charges: "Charges",
  credits: "Credits",
  balance: "Balance",
  invoice: "Invoice",
  payment: "Payment",
  onlinePayment: "Payment (online)",
  creditNote: "Credit note",
  balanceForward: "Balance brought forward",
  openItemsTitle: "Outstanding invoices",
  invoiceNo: "Invoice #",
  invoiceDate: "Invoice date",
  amount: "Amount",
  paid: "Paid",
  outstanding: "Outstanding",
  daysOverdue: "Days overdue",
  aging: "Aging summary",
  current: "Current",
  d1_30: "1-30 days",
  d31_60: "31-60 days",
  d61_90: "61-90 days",
  d90_plus: "Over 90 days",
  unapplied: "Unapplied credits",
  total: "Total",
  currency: "Currency",
  page: "Page",
  of: "of",
  noActivity: "No transactions in this period.",
  footer: "Please review this statement and contact us within 14 days if anything is incorrect.",
  remittance: "Please quote your account name with every payment.",
  customerAccount: "Account",
  forInvoice: "for",
  asAt: "As at",
  dear: "Dear",
  emailIntro: "Please find attached your statement for",
  regards: "Kind regards",
};

const LABELS: Record<StatementLanguage, StatementLabels> = {
  en: EN,
  fr: {
    title: "Relevé de compte",
    statementDate: "Date du relevé",
    period: "Période",
    to: "au",
    from: "De",
    billTo: "Relevé adressé à",
    accountSummary: "Résumé du compte",
    openingBalance: "Solde d'ouverture",
    invoicesIssued: "Factures émises",
    paymentsReceived: "Paiements reçus",
    creditsIssued: "Notes de crédit",
    closingBalance: "Solde de clôture",
    amountDue: "Montant dû",
    overdue: "En retard",
    date: "Date",
    type: "Type",
    reference: "Référence",
    details: "Détails",
    dueDate: "Échéance",
    charges: "Débits",
    credits: "Crédits",
    balance: "Solde",
    invoice: "Facture",
    payment: "Paiement",
    onlinePayment: "Paiement (en ligne)",
    creditNote: "Note de crédit",
    balanceForward: "Solde reporté",
    openItemsTitle: "Factures impayées",
    invoiceNo: "Facture n°",
    invoiceDate: "Date de facture",
    amount: "Montant",
    paid: "Payé",
    outstanding: "Restant dû",
    daysOverdue: "Jours de retard",
    aging: "Ancienneté des soldes",
    current: "Courant",
    d1_30: "1-30 jours",
    d31_60: "31-60 jours",
    d61_90: "61-90 jours",
    d90_plus: "Plus de 90 jours",
    unapplied: "Crédits non affectés",
    total: "Total",
    currency: "Devise",
    page: "Page",
    of: "sur",
    noActivity: "Aucune opération sur cette période.",
    footer: "Veuillez vérifier ce relevé et nous contacter sous 14 jours en cas d'erreur.",
    remittance: "Merci d'indiquer le nom de votre compte avec chaque paiement.",
    customerAccount: "Compte",
    forInvoice: "pour",

    asAt: "Au",
    dear: "Bonjour",
    emailIntro: "Veuillez trouver ci-joint votre relevé de compte pour la période du",
    regards: "Cordialement",
  },
  es: {
    title: "Estado de cuenta",
    statementDate: "Fecha del estado",
    period: "Período",
    to: "al",
    from: "De",
    billTo: "Estado dirigido a",
    accountSummary: "Resumen de la cuenta",
    openingBalance: "Saldo inicial",
    invoicesIssued: "Facturas emitidas",
    paymentsReceived: "Pagos recibidos",
    creditsIssued: "Notas de crédito",
    closingBalance: "Saldo final",
    amountDue: "Importe adeudado",
    overdue: "Vencido",
    date: "Fecha",
    type: "Tipo",
    reference: "Referencia",
    details: "Detalle",
    dueDate: "Vencimiento",
    charges: "Cargos",
    credits: "Abonos",
    balance: "Saldo",
    invoice: "Factura",
    payment: "Pago",
    onlinePayment: "Pago (en línea)",
    creditNote: "Nota de crédito",
    balanceForward: "Saldo anterior",
    openItemsTitle: "Facturas pendientes",
    invoiceNo: "Factura n.º",
    invoiceDate: "Fecha de factura",
    amount: "Importe",
    paid: "Pagado",
    outstanding: "Pendiente",
    daysOverdue: "Días vencidos",
    aging: "Antigüedad de saldos",
    current: "Al corriente",
    d1_30: "1-30 días",
    d31_60: "31-60 días",
    d61_90: "61-90 días",
    d90_plus: "Más de 90 días",
    unapplied: "Créditos sin aplicar",
    total: "Total",
    currency: "Moneda",
    page: "Página",
    of: "de",
    noActivity: "Sin movimientos en este período.",
    footer: "Revise este estado de cuenta y contáctenos dentro de 14 días si hay algún error.",
    remittance: "Indique el nombre de su cuenta en cada pago.",
    customerAccount: "Cuenta",
    forInvoice: "de",

    asAt: "Al",
    dear: "Estimado/a",
    emailIntro: "Adjuntamos su estado de cuenta del período",
    regards: "Saludos cordiales",
  },
  pt: {
    title: "Extrato de conta",
    statementDate: "Data do extrato",
    period: "Período",
    to: "a",
    from: "De",
    billTo: "Extrato para",
    accountSummary: "Resumo da conta",
    openingBalance: "Saldo inicial",
    invoicesIssued: "Faturas emitidas",
    paymentsReceived: "Pagamentos recebidos",
    creditsIssued: "Notas de crédito",
    closingBalance: "Saldo final",
    amountDue: "Valor devido",
    overdue: "Em atraso",
    date: "Data",
    type: "Tipo",
    reference: "Referência",
    details: "Detalhes",
    dueDate: "Vencimento",
    charges: "Débitos",
    credits: "Créditos",
    balance: "Saldo",
    invoice: "Fatura",
    payment: "Pagamento",
    onlinePayment: "Pagamento (online)",
    creditNote: "Nota de crédito",
    balanceForward: "Saldo transportado",
    openItemsTitle: "Faturas em aberto",
    invoiceNo: "Fatura n.º",
    invoiceDate: "Data da fatura",
    amount: "Valor",
    paid: "Pago",
    outstanding: "Em aberto",
    daysOverdue: "Dias em atraso",
    aging: "Antiguidade de saldos",
    current: "A vencer",
    d1_30: "1-30 dias",
    d31_60: "31-60 dias",
    d61_90: "61-90 dias",
    d90_plus: "Mais de 90 dias",
    unapplied: "Créditos não aplicados",
    total: "Total",
    currency: "Moeda",
    page: "Página",
    of: "de",
    noActivity: "Sem movimentos neste período.",
    footer: "Verifique este extrato e contacte-nos no prazo de 14 dias se houver algum erro.",
    remittance: "Indique o nome da sua conta em cada pagamento.",
    customerAccount: "Conta",
    forInvoice: "da",

    asAt: "Em",
    dear: "Caro(a)",
    emailIntro: "Segue em anexo o seu extrato do período",
    regards: "Com os melhores cumprimentos",
  },
  de: {
    title: "Kontoauszug",
    statementDate: "Auszugsdatum",
    period: "Zeitraum",
    to: "bis",
    from: "Von",
    billTo: "Kontoauszug für",
    accountSummary: "Kontoübersicht",
    openingBalance: "Anfangssaldo",
    invoicesIssued: "Rechnungen",
    paymentsReceived: "Zahlungseingänge",
    creditsIssued: "Gutschriften",
    closingBalance: "Schlusssaldo",
    amountDue: "Offener Betrag",
    overdue: "Überfällig",
    date: "Datum",
    type: "Art",
    reference: "Referenz",
    details: "Details",
    dueDate: "Fällig am",
    charges: "Soll",
    credits: "Haben",
    balance: "Saldo",
    invoice: "Rechnung",
    payment: "Zahlung",
    onlinePayment: "Zahlung (online)",
    creditNote: "Gutschrift",
    balanceForward: "Saldovortrag",
    openItemsTitle: "Offene Rechnungen",
    invoiceNo: "Rechnung Nr.",
    invoiceDate: "Rechnungsdatum",
    amount: "Betrag",
    paid: "Bezahlt",
    outstanding: "Offen",
    daysOverdue: "Tage überfällig",
    aging: "Altersstruktur",
    current: "Nicht fällig",
    d1_30: "1-30 Tage",
    d31_60: "31-60 Tage",
    d61_90: "61-90 Tage",
    d90_plus: "Über 90 Tage",
    unapplied: "Nicht zugeordnete Gutschriften",
    total: "Gesamt",
    currency: "Währung",
    page: "Seite",
    of: "von",
    noActivity: "Keine Buchungen in diesem Zeitraum.",
    footer: "Bitte prüfen Sie diesen Auszug und melden Sie Abweichungen innerhalb von 14 Tagen.",
    remittance: "Bitte geben Sie bei jeder Zahlung Ihren Kontonamen an.",
    customerAccount: "Konto",
    forInvoice: "zu",

    asAt: "Stand",
    dear: "Guten Tag",
    emailIntro: "anbei erhalten Sie Ihren Kontoauszug für den Zeitraum",
    regards: "Mit freundlichen Grüßen",
  },
  it: {
    title: "Estratto conto",
    statementDate: "Data estratto",
    period: "Periodo",
    to: "al",
    from: "Da",
    billTo: "Estratto conto per",
    accountSummary: "Riepilogo conto",
    openingBalance: "Saldo iniziale",
    invoicesIssued: "Fatture emesse",
    paymentsReceived: "Pagamenti ricevuti",
    creditsIssued: "Note di credito",
    closingBalance: "Saldo finale",
    amountDue: "Importo dovuto",
    overdue: "Scaduto",
    date: "Data",
    type: "Tipo",
    reference: "Riferimento",
    details: "Dettagli",
    dueDate: "Scadenza",
    charges: "Dare",
    credits: "Avere",
    balance: "Saldo",
    invoice: "Fattura",
    payment: "Pagamento",
    onlinePayment: "Pagamento (online)",
    creditNote: "Nota di credito",
    balanceForward: "Saldo riportato",
    openItemsTitle: "Fatture aperte",
    invoiceNo: "Fattura n.",
    invoiceDate: "Data fattura",
    amount: "Importo",
    paid: "Pagato",
    outstanding: "Da pagare",
    daysOverdue: "Giorni di ritardo",
    aging: "Anzianità dei crediti",
    current: "Non scaduto",
    d1_30: "1-30 giorni",
    d31_60: "31-60 giorni",
    d61_90: "61-90 giorni",
    d90_plus: "Oltre 90 giorni",
    unapplied: "Crediti non applicati",
    total: "Totale",
    currency: "Valuta",
    page: "Pagina",
    of: "di",
    noActivity: "Nessun movimento nel periodo.",
    footer: "Vi preghiamo di verificare l'estratto e di contattarci entro 14 giorni in caso di errori.",
    remittance: "Indicate il nome del vostro conto in ogni pagamento.",
    customerAccount: "Conto",
    forInvoice: "per",

    asAt: "Al",
    dear: "Gentile",
    emailIntro: "In allegato trova il suo estratto conto per il periodo",
    regards: "Cordiali saluti",
  },
  nl: {
    title: "Rekeningoverzicht",
    statementDate: "Datum overzicht",
    period: "Periode",
    to: "tot",
    from: "Van",
    billTo: "Overzicht voor",
    accountSummary: "Samenvatting",
    openingBalance: "Beginsaldo",
    invoicesIssued: "Facturen",
    paymentsReceived: "Ontvangen betalingen",
    creditsIssued: "Creditnota's",
    closingBalance: "Eindsaldo",
    amountDue: "Te betalen",
    overdue: "Vervallen",
    date: "Datum",
    type: "Soort",
    reference: "Referentie",
    details: "Details",
    dueDate: "Vervaldatum",
    charges: "Debet",
    credits: "Credit",
    balance: "Saldo",
    invoice: "Factuur",
    payment: "Betaling",
    onlinePayment: "Betaling (online)",
    creditNote: "Creditnota",
    balanceForward: "Saldo overgebracht",
    openItemsTitle: "Openstaande facturen",
    invoiceNo: "Factuurnr.",
    invoiceDate: "Factuurdatum",
    amount: "Bedrag",
    paid: "Betaald",
    outstanding: "Openstaand",
    daysOverdue: "Dagen vervallen",
    aging: "Ouderdomsanalyse",
    current: "Niet vervallen",
    d1_30: "1-30 dagen",
    d31_60: "31-60 dagen",
    d61_90: "61-90 dagen",
    d90_plus: "Meer dan 90 dagen",
    unapplied: "Niet toegewezen tegoeden",
    total: "Totaal",
    currency: "Valuta",
    page: "Pagina",
    of: "van",
    noActivity: "Geen transacties in deze periode.",
    footer: "Controleer dit overzicht en neem binnen 14 dagen contact op bij onjuistheden.",
    remittance: "Vermeld bij elke betaling uw rekeningnaam.",
    customerAccount: "Rekening",
    forInvoice: "voor",

    asAt: "Per",
    dear: "Beste",
    emailIntro: "Hierbij ontvangt u uw rekeningoverzicht over de periode",
    regards: "Met vriendelijke groet",
  },
};

/** North American usage: "Customer Statement" reads more naturally there. */
const CUSTOMER_STATEMENT_COUNTRIES = new Set(["US", "CA", "PH"]);

/** Tax registration label printed beside the seller's and customer's tax number. */
const TAX_ID_LABELS: Record<string, string> = {
  CA: "GST/HST No.", US: "EIN", MX: "RFC", AR: "CUIT", BR: "CNPJ", CL: "RUT", CO: "NIT", PE: "RUC",
  GB: "VAT Reg. No.", IE: "VAT No.", DE: "USt-IdNr.", AT: "UID-Nr.", CH: "MWST-Nr.", FR: "N° TVA",
  BE: "BTW-nr.", NL: "BTW-nr.", IT: "P. IVA", ES: "NIF", PT: "NIF", PL: "NIP", CZ: "DIČ", SE: "Momsreg.nr",
  NO: "Org.nr. MVA", DK: "CVR-nr.", FI: "ALV-nro", RO: "CUI", HU: "Adószám", GR: "ΑΦΜ", HR: "OIB",
  UA: "ІПН", TR: "VKN",
  AU: "ABN", NZ: "GST No.", JP: "Registration No.", KR: "BRN", CN: "USCC", HK: "BR No.",
  SG: "GST Reg. No.", MY: "SST No.", TH: "Tax ID", ID: "NPWP", PH: "TIN", VN: "MST", IN: "GSTIN",
  PK: "NTN", BD: "BIN", LK: "VAT No.", NP: "PAN",
  AE: "TRN", SA: "VAT No.", QA: "Tax Card No.", KW: "Tax ID", OM: "VATIN", BH: "VAT Account No.", IL: "VAT No.",
  ZA: "VAT No.", NG: "TIN", EG: "Tax Reg. No.", MA: "ICE", GH: "TIN", KE: "KRA PIN", TZ: "TIN",
  UG: "TIN", RW: "TIN", ET: "TIN", ZM: "TPIN", BI: "NIF",
};

/** Some labels above use non-Latin letters; PDFs get a Latin equivalent. */
const PDF_TAX_ID_FALLBACK: Record<string, string> = { GR: "AFM", UA: "IPN", CZ: "DIC" };

const LANGUAGE_BY_LOCALE_PREFIX: Record<string, StatementLanguage> = {
  fr: "fr", es: "es", pt: "pt", de: "de", it: "it", nl: "nl",
};

export function defaultStatementLanguage(countryCode: string | null | undefined): StatementLanguage {
  const locale = getLocaleForCountry((countryCode || "").toUpperCase()) || "en";
  return LANGUAGE_BY_LOCALE_PREFIX[locale.slice(0, 2)] ?? "en";
}

export function getStatementLabels(language: StatementLanguage, countryCode?: string | null): StatementLabels {
  const labels = LABELS[language] ?? EN;
  if (language === "en" && countryCode && CUSTOMER_STATEMENT_COUNTRIES.has(countryCode.toUpperCase())) {
    return { ...labels, title: "Customer Statement" };
  }
  return labels;
}

export function taxIdLabel(countryCode: string | null | undefined, forPdf = false): string {
  const cc = (countryCode || "").toUpperCase();
  if (forPdf && PDF_TAX_ID_FALLBACK[cc]) return PDF_TAX_ID_FALLBACK[cc];
  return TAX_ID_LABELS[cc] ?? "Tax ID";
}

export function supportedStatementCountries(): string[] {
  return Object.keys(COUNTRY_LOCALIZATIONS);
}

// ── Formatting ──────────────────────────────────────────────────────────────

/** Strip bidi marks and swap special spaces for plain spaces. */
export function pdfSafe(text: string): string {
  return text
    .replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\u00a0\u202f\u2009\u2007]/g, " ")
    .replace(/\u2212/g, "-");
}

export interface StatementFormatter {
  locale: string;
  money: (n: number) => string;
  /** Number without currency, for table columns where the currency is in the header. */
  number: (n: number) => string;
  date: (iso: string) => string;
}

/**
 * @param forPdf Latin digits, ISO code instead of a symbol, PDF-safe spaces.
 */
export function statementFormatter(
  countryCode: string | null | undefined,
  currency: string,
  opts: { forPdf?: boolean } = {},
): StatementFormatter {
  const cc = (countryCode || "").toUpperCase();
  const baseLocale = getLocaleForCountry(cc) || "en-US";
  const locale = opts.forPdf ? `${baseLocale}-u-nu-latn-ca-gregory` : `${baseLocale}-u-ca-gregory`;
  const safe = (s: string) => (opts.forPdf ? pdfSafe(s) : s);

  let moneyFmt: Intl.NumberFormat;
  let numberFmt: Intl.NumberFormat;
  let dateFmt: Intl.DateTimeFormat;
  try {
    moneyFmt = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: opts.forPdf ? "code" : "symbol",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    numberFmt = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    dateFmt = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" });
  } catch {
    moneyFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    numberFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    dateFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC" });
  }

  return {
    locale: baseLocale,
    money: (n) => safe(moneyFmt.format(Math.abs(n) < 0.005 ? 0 : n)),
    number: (n) => safe(numberFmt.format(Math.abs(n) < 0.005 ? 0 : n)),
    date: (iso) => {
      if (!iso) return "";
      const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? iso : safe(dateFmt.format(d));
    },
  };
}

/**
 * Normalise a customer phone number to E.164 for SMS, using the country's
 * dialling code for local numbers ("0803 555 0101" in Nigeria → +2348035550101).
 * Returns null when there aren't enough digits to be a phone number.
 */
export function toE164(phone: string | null | undefined, countryCode: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7) return null;
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  const dial = (COUNTRY_LOCALIZATIONS[(countryCode || "").toUpperCase()]?.phoneCode || "").replace(/\D/g, "");
  if (!dial) return `+${digits}`;
  if (digits.startsWith(dial) && digits.length > dial.length + 6) return `+${digits}`;
  // North American numbers have no trunk 0; most others drop a leading 0.
  return `+${dial}${digits.replace(/^0+/, "")}`;
}
