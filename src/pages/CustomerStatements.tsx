import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  Mail,
  MessageSquare,
  ScrollText,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCustomers } from "@/hooks/useCustomers";
import { useCurrentOrganization } from "@/hooks/useOrganization";
import { useCustomerStatementData } from "@/hooks/useCustomerStatement";
import { getDocumentLogoUrl } from "@/lib/getDocumentLogo";
import { buildCustomerStatement, type StatementLine, type StatementType } from "@/lib/sales/customerStatement";
import {
  downloadStatementPdf,
  downloadStatementWorkbook,
  loadLogoDataUrl,
  type StatementDocument,
} from "@/lib/sales/statementExport";
import {
  defaultStatementLanguage,
  getStatementLabels,
  statementFormatter,
  STATEMENT_LANGUAGES,
  type StatementLanguage,
} from "@/lib/sales/statementLocale";
import { StatementShareDialog, type StatementShareChannel } from "@/components/sales/StatementShareDialog";
import { cn } from "@/lib/utils";
import { COUNTRY_LOCALIZATIONS } from "@/data/countryLocalizations";
import { presetRange, isoDate as iso, type PeriodPreset } from "@/lib/sales/statementPeriods";

export default function CustomerStatements() {
  const { organization } = useCurrentOrganization();
  const { customers, isLoading: customersLoading } = useCustomers();
  const [params, setParams] = useSearchParams();
  const countryCode = (organization?.country || "CA").toUpperCase();

  const [customerId, setCustomerId] = useState<string>(params.get("customer") ?? "");
  const [type, setType] = useState<StatementType>("activity");
  const [preset, setPreset] = useState<PeriodPreset>("this_month");
  const [range, setRange] = useState(() => presetRange("this_month"));
  const [currency, setCurrency] = useState<string>("");
  const [language, setLanguage] = useState<StatementLanguage>(() => defaultStatementLanguage(countryCode));
  const [share, setShare] = useState<StatementShareChannel | null>(null);
  const [busy, setBusy] = useState<"pdf" | "xlsx" | null>(null);

  useEffect(() => setLanguage(defaultStatementLanguage(countryCode)), [countryCode]);
  useEffect(() => setCurrency(""), [customerId]);

  const customer = customers.find((c) => c.id === customerId) ?? null;
  const { data, isLoading, error } = useCustomerStatementData(customerId || null);

  const statement = useMemo(() => {
    if (!data || !customer) return null;
    return buildCustomerStatement({
      ...data,
      periodStart: range.start,
      periodEnd: range.end,
      type,
      currency: currency || undefined,
      customerCurrency: customer.default_currency,
      orgCurrency: organization?.currency,
    });
  }, [data, customer, range, type, currency, organization?.currency]);

  const t = useMemo(() => getStatementLabels(language, countryCode), [language, countryCode]);
  const f = useMemo(
    () => statementFormatter(countryCode, statement?.currency || organization?.currency || "USD"),
    [countryCode, statement?.currency, organization?.currency],
  );

  const docBase = useMemo((): StatementDocument | null => {
    if (!statement || !customer || !organization) return null;
    return {
      statement,
      countryCode,
      language,
      statementDate: iso(new Date()),
      organization: {
        name: organization.legal_name || organization.name,
        addressLines: [
          organization.address_line1,
          organization.address_line2,
          [organization.city, organization.province, organization.postal_code].filter(Boolean).join(", "),
        ],
        email: organization.email,
        phone: organization.phone,
        taxNumber: organization.business_number,
      },
      customer: {
        name: customer.name,
        addressLines: [
          customer.address_line1,
          customer.address_line2,
          [customer.city, customer.province, customer.postal_code].filter(Boolean).join(", "),
          customer.country && COUNTRY_LOCALIZATIONS[customer.country.toUpperCase()]
            ? COUNTRY_LOCALIZATIONS[customer.country.toUpperCase()].name
            : customer.country,
        ],
        email: customer.email,
        phone: customer.phone,
        taxNumber: customer.tax_number,
      },
    };
  }, [statement, customer, organization, countryCode, language]);

  const withLogo = async (): Promise<StatementDocument> => {
    const logoDataUrl = await loadLogoDataUrl(getDocumentLogoUrl(organization, "statement"));
    return { ...docBase!, organization: { ...docBase!.organization, logoDataUrl } };
  };

  const download = async (kind: "pdf" | "xlsx") => {
    if (!docBase) return;
    setBusy(kind);
    try {
      if (kind === "pdf") downloadStatementPdf(await withLogo());
      else downloadStatementWorkbook(docBase);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Download failed");
    } finally {
      setBusy(null);
    }
  };

  const selectCustomer = (id: string) => {
    setCustomerId(id);
    const next = new URLSearchParams(params);
    next.set("customer", id);
    setParams(next, { replace: true });
  };

  const choosePreset = (p: PeriodPreset) => {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p));
  };

  const customerOptions = useMemo(
    () => customers.map((c) => ({ value: c.id, label: c.name, keywords: [c.email, c.phone].filter(Boolean).join(" ") })),
    [customers],
  );
  const currencies = statement ? [statement.currency, ...statement.otherCurrencies] : [];

  const typeLabel = (l: StatementLine) =>
    ({ opening: t.balanceForward, invoice: t.invoice, payment: t.payment, online_payment: t.onlinePayment, credit_note: t.creditNote })[l.kind];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ScrollText className="h-6 w-6 text-primary" /> Customer Statements
          </h1>
          <p className="text-muted-foreground text-sm">
            Account statements with aging, ready to email, text or download.
          </p>
        </div>
        {docBase && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setShare("email")}>
              <Mail className="mr-2 h-4 w-4" /> Email
            </Button>
            <Button variant="outline" onClick={() => setShare("sms")}>
              <MessageSquare className="mr-2 h-4 w-4" /> SMS
            </Button>
            <Button variant="outline" onClick={() => download("xlsx")} disabled={busy !== null}>
              <FileSpreadsheet className="mr-2 h-4 w-4" /> Excel
            </Button>
            <Button onClick={() => download("pdf")} disabled={busy !== null}>
              <Download className="mr-2 h-4 w-4" /> PDF
            </Button>
          </div>
        )}
      </div>

      <Card>
        <CardContent className="grid gap-4 pt-6 md:grid-cols-2 lg:grid-cols-6">
          <div className="space-y-1.5 lg:col-span-2">
            <Label>Customer</Label>
            <SearchableSelect
              value={customerId}
              onValueChange={selectCustomer}
              options={customerOptions}
              placeholder={customersLoading ? "Loading customers…" : "Select a customer"}
              searchPlaceholder="Search customers…"
              emptyText="No customers found"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Statement type</Label>
            <Select value={type} onValueChange={(v) => setType(v as StatementType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="activity">Balance forward</SelectItem>
                <SelectItem value="open_items">Open items</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{type === "activity" ? "Period" : "As at"}</Label>
            <Select value={preset} onValueChange={(v) => choosePreset(v as PeriodPreset)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="this_month">This month</SelectItem>
                <SelectItem value="last_month">Last month</SelectItem>
                <SelectItem value="this_quarter">This quarter</SelectItem>
                <SelectItem value="last_90">Last 90 days</SelectItem>
                <SelectItem value="ytd">Year to date</SelectItem>
                <SelectItem value="custom">Custom dates</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Language</Label>
            <Select value={language} onValueChange={(v) => setLanguage(v as StatementLanguage)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATEMENT_LANGUAGES.map((l) => (
                  <SelectItem key={l.code} value={l.code}>{l.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Currency</Label>
            <Select value={statement?.currency ?? ""} onValueChange={setCurrency} disabled={currencies.length < 2}>
              <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>
                {currencies.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {preset === "custom" && (
            <>
              {type === "activity" && (
                <div className="space-y-1.5">
                  <Label htmlFor="stmt-from">From</Label>
                  <Input id="stmt-from" type="date" value={range.start} max={range.end}
                    onChange={(e) => e.target.value && setRange((r) => ({ ...r, start: e.target.value }))} />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="stmt-to">{type === "activity" ? "To" : "As at"}</Label>
                <Input id="stmt-to" type="date" value={range.end} min={type === "activity" ? range.start : undefined}
                  onChange={(e) => e.target.value && setRange((r) => ({ ...r, end: e.target.value }))} />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {!customerId && (
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground">
            <FileText className="mx-auto mb-3 h-10 w-10 opacity-40" />
            Choose a customer to prepare their statement.
          </CardContent>
        </Card>
      )}

      {customerId && isLoading && <Skeleton className="h-72 w-full" />}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>Couldn't load this customer's transactions: {(error as Error).message}</AlertDescription>
        </Alert>
      )}

      {statement && customer && (
        <>
          {statement.warnings.map((w) => (
            <Alert key={w}>
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{w}</AlertDescription>
            </Alert>
          ))}

          <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
            {(type === "activity"
              ? [
                  [t.openingBalance, statement.openingBalance],
                  [t.invoicesIssued, statement.totalInvoiced],
                  [t.paymentsReceived, -statement.totalPaid],
                  [t.creditsIssued, -statement.totalCredited],
                  [t.amountDue, statement.closingBalance],
                ]
              : [
                  [t.current, statement.aging.current],
                  [t.d1_30, statement.aging.d1_30],
                  [t.d31_60, statement.aging.d31_60],
                  [`${t.d61_90} / ${t.d90_plus}`, statement.aging.d61_90 + statement.aging.d90_plus],
                  [t.amountDue, statement.closingBalance],
                ]
            ).map(([label, value], i) => (
              <Card key={label as string} className={cn(i === 4 && "border-primary/40 bg-primary/5")}>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className={cn("mt-1 text-lg font-semibold tabular-nums", i === 4 && "text-primary")}>
                    {f.money(value as number)}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">
                {t.title} — {customer.name}
              </CardTitle>
              {statement.overdue > 0 && (
                <Badge variant="destructive">{t.overdue}: {f.money(statement.overdue)}</Badge>
              )}
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {type === "activity" ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.date}</TableHead>
                      <TableHead>{t.type}</TableHead>
                      <TableHead>{t.reference}</TableHead>
                      <TableHead>{t.details}</TableHead>
                      <TableHead>{t.dueDate}</TableHead>
                      <TableHead className="text-right">{t.charges}</TableHead>
                      <TableHead className="text-right">{t.credits}</TableHead>
                      <TableHead className="text-right">{t.balance}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {statement.lines.map((l, i) => (
                      <TableRow key={i} className={cn(l.kind === "opening" && "font-medium bg-muted/40")}>
                        <TableCell className="whitespace-nowrap">{f.date(l.date)}</TableCell>
                        <TableCell>{typeLabel(l)}</TableCell>
                        <TableCell>{l.reference}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {l.kind !== "invoice" && l.kind !== "opening" && l.description ? `${t.forInvoice} ${l.description}` : l.description}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{l.dueDate ? f.date(l.dueDate) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums">{l.debit ? f.number(l.debit) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums">{l.credit ? f.number(l.credit) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">{f.number(l.balance)}</TableCell>
                      </TableRow>
                    ))}
                    {statement.lines.length === 1 && (
                      <TableRow>
                        <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">{t.noActivity}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={7}>{t.closingBalance}</TableCell>
                      <TableCell className="text-right tabular-nums">{f.money(statement.closingBalance)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.invoiceNo}</TableHead>
                      <TableHead>{t.invoiceDate}</TableHead>
                      <TableHead>{t.dueDate}</TableHead>
                      <TableHead className="text-right">{t.amount}</TableHead>
                      <TableHead className="text-right">{t.paid}</TableHead>
                      <TableHead className="text-right">{t.outstanding}</TableHead>
                      <TableHead className="text-right">{t.daysOverdue}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {statement.openItems.map((o) => (
                      <TableRow key={o.invoiceId}>
                        <TableCell>{o.invoiceNumber}</TableCell>
                        <TableCell>{f.date(o.invoiceDate)}</TableCell>
                        <TableCell>{f.date(o.dueDate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{f.number(o.total)}</TableCell>
                        <TableCell className="text-right tabular-nums">{f.number(o.paid)}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">{f.number(o.outstanding)}</TableCell>
                        <TableCell className={cn("text-right", o.daysOverdue > 0 && "text-destructive")}>
                          {o.daysOverdue || "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                    {statement.openItems.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">{t.noActivity}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              )}

              <div className="mt-6">
                <p className="mb-2 text-sm font-medium">{t.aging}</p>
                <div className="grid grid-cols-3 gap-2 text-sm md:grid-cols-7">
                  {[
                    [t.current, statement.aging.current],
                    [t.d1_30, statement.aging.d1_30],
                    [t.d31_60, statement.aging.d31_60],
                    [t.d61_90, statement.aging.d61_90],
                    [t.d90_plus, statement.aging.d90_plus],
                    [t.unapplied, statement.aging.unapplied],
                    [t.amountDue, statement.aging.total],
                  ].map(([label, value], i) => (
                    <div key={label as string} className={cn("rounded-md border p-2", i === 6 && "border-primary/40 bg-primary/5")}>
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <p className={cn("tabular-nums font-medium", i >= 1 && i <= 4 && (value as number) > 0 && "text-destructive")}>
                        {f.number(value as number)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {share && docBase && organization && customer && (
        <StatementShareDialog
          open={!!share}
          onOpenChange={(o) => !o && setShare(null)}
          channel={share}
          preview={docBase}
          getDocument={withLogo}
          organizationId={organization.id}
          customerId={customer.id}
          customerEmail={customer.email}
          customerPhone={customer.phone}
          customerCountry={customer.country}
        />
      )}
    </div>
  );
}
