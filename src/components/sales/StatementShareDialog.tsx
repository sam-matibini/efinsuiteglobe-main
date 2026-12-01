/**
 * Send a customer statement by email (PDF attached, Excel optional) or SMS
 * (secure link to the PDF).
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Mail, MessageSquare, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useMessaging } from "@/hooks/useMessaging";
import {
  blobToBase64,
  buildStatementPdf,
  statementFileName,
  statementWorkbookBase64,
  type StatementDocument,
} from "@/lib/sales/statementExport";
import { getStatementLabels, statementFormatter, toE164 } from "@/lib/sales/statementLocale";

export type StatementShareChannel = "email" | "sms";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channel: StatementShareChannel;
  /** Built lazily so the logo is loaded only when sharing. */
  getDocument: () => Promise<StatementDocument>;
  preview: StatementDocument;
  organizationId: string;
  customerId: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  customerCountry?: string | null;
}

const LINK_DAYS = 14;
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function StatementShareDialog({
  open,
  onOpenChange,
  channel,
  getDocument,
  preview,
  organizationId,
  customerId,
  customerEmail,
  customerPhone,
  customerCountry,
}: Props) {
  const { sendEmail } = useMessaging();
  const [tab, setTab] = useState<StatementShareChannel>(channel);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [attachExcel, setAttachExcel] = useState(false);
  const [sending, setSending] = useState(false);

  const t = useMemo(() => getStatementLabels(preview.language, preview.countryCode), [preview.language, preview.countryCode]);
  const f = useMemo(
    () => statementFormatter(preview.countryCode, preview.statement.currency),
    [preview.countryCode, preview.statement.currency],
  );
  const s = preview.statement;
  const periodText =
    s.type === "activity" ? `${f.date(s.periodStart)} ${t.to} ${f.date(s.periodEnd)}` : `${t.asAt} ${f.date(s.periodEnd)}`;

  useEffect(() => {
    if (!open) return;
    setTab(channel);
    setEmail(customerEmail ?? "");
    setPhone(customerPhone ?? "");
    setMessage(
      `${t.dear} ${preview.customer.name},\n\n${t.emailIntro} ${periodText}.\n` +
        `${t.amountDue}: ${f.money(s.closingBalance)}` +
        (s.overdue > 0 ? ` (${t.overdue.toLowerCase()}: ${f.money(s.overdue)})` : "") +
        `.\n\n${t.regards},\n${preview.organization.name}`,
    );
  }, [open, channel, customerEmail, customerPhone, preview.customer.name, preview.organization.name, t, periodText, f, s.closingBalance, s.overdue]);

  // Customer country may be stored as a name; only use it when it's an ISO code.
  const smsCountry = customerCountry && /^[A-Za-z]{2}$/.test(customerCountry) ? customerCountry : preview.countryCode;

  // SMS uses ISO codes (NGN, not ₦): symbols outside the GSM alphabet switch the
  // whole message to Unicode, which halves the characters per SMS.
  const smsFmt = useMemo(
    () => statementFormatter(preview.countryCode, s.currency, { forPdf: true }),
    [preview.countryCode, s.currency],
  );
  const smsMoney = smsFmt.money;
  const smsPeriod =
    s.type === "activity"
      ? `${smsFmt.date(s.periodStart)} ${t.to} ${smsFmt.date(s.periodEnd)}`
      : `${t.asAt} ${smsFmt.date(s.periodEnd)}`;
  const smsText = `${preview.organization.name}: ${t.title} ${smsPeriod}. ${t.amountDue} ${smsMoney(s.closingBalance)}${
    s.overdue > 0 ? `, ${t.overdue.toLowerCase()} ${smsMoney(s.overdue)}` : ""
  }.`;

  const subject = `${t.title} - ${preview.customer.name} - ${periodText}`;

  const handleEmail = async () => {
    if (!email.trim()) return toast.error("Enter the customer's email address");
    setSending(true);
    try {
      const doc = await getDocument();
      const pdf = buildStatementPdf(doc);
      const attachments = [
        { content: await blobToBase64(pdf.output("blob")), filename: statementFileName(doc, "pdf"), mimeType: "application/pdf" },
        ...(attachExcel
          ? [{
              content: statementWorkbookBase64(doc),
              filename: statementFileName(doc, "xlsx"),
              mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            }]
          : []),
      ];
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <div style="background:#1e40af;padding:18px 22px;border-radius:8px 8px 0 0;">
            <div style="color:#fff;font-size:20px;font-weight:700;">${escapeHtml(preview.organization.name)}</div>
            <div style="color:#c7d2fe;font-size:12px;margin-top:2px;">${escapeHtml(t.title)}</div>
          </div>
          <div style="background:#f9fafb;padding:22px;border:1px solid #e5e7eb;border-top:0;">
            <div style="white-space:pre-wrap;font-size:14px;line-height:1.6;color:#374151;">${escapeHtml(message)}</div>
            <table style="width:100%;margin-top:20px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;border-collapse:separate;padding:10px 14px;">
              <tr><td style="padding:6px 0;color:#6b7280;">${escapeHtml(t.period)}</td><td style="text-align:right;color:#111827;">${escapeHtml(periodText)}</td></tr>
              <tr><td style="padding:6px 0;color:#6b7280;">${escapeHtml(t.overdue)}</td><td style="text-align:right;color:${s.overdue > 0 ? "#b91c1c" : "#111827"};">${escapeHtml(f.money(s.overdue))}</td></tr>
              <tr><td style="padding:6px 0;color:#6b7280;">${escapeHtml(t.amountDue)}</td><td style="text-align:right;font-weight:700;font-size:18px;color:#1e40af;">${escapeHtml(f.money(s.closingBalance))}</td></tr>
            </table>
            <p style="font-size:12px;color:#6b7280;margin-top:16px;">📎 ${escapeHtml(statementFileName(doc, "pdf"))}${attachExcel ? ` + ${escapeHtml(statementFileName(doc, "xlsx"))}` : ""}</p>
          </div>
        </div>`;
      const result = await sendEmail(email.trim(), subject, message, html, "sendgrid", undefined, attachments);
      if (!result.success) throw new Error(result.error || "Email could not be sent");
      toast.success(`Statement emailed to ${email.trim()}`);
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Email could not be sent");
    } finally {
      setSending(false);
    }
  };

  /** Upload the PDF and return a time-limited link for the SMS. */
  const uploadPdf = async (doc: StatementDocument): Promise<string | null> => {
    const blob = buildStatementPdf(doc).output("blob");
    const path = `shared-statements/${organizationId}/${customerId}/${Date.now()}.pdf`;
    const { error } = await supabase.storage.from("documents").upload(path, blob, { contentType: "application/pdf", upsert: true });
    if (error) {
      console.error("Statement upload failed:", error);
      return null;
    }
    const signed = await supabase.storage.from("documents").createSignedUrl(path, LINK_DAYS * 86_400);
    if (signed.data?.signedUrl) return signed.data.signedUrl;
    return supabase.storage.from("documents").getPublicUrl(path).data?.publicUrl ?? null;
  };

  const handleSms = async () => {
    const to = toE164(phone, smsCountry);
    if (!to) return toast.error("Enter a valid mobile number, including the country code if it's not local");
    setSending(true);
    try {
      const doc = await getDocument();
      const link = await uploadPdf(doc);
      const text = link ? `${smsText} View statement: ${link}` : smsText;
      const { data, error } = await supabase.functions.invoke("twilio-send-message", {
        body: { action: "send", channel: "sms", to, message: text },
      });
      if (error || !data?.success) {
        // Fall back to the phone's messaging app so the user can still send it.
        window.location.href = `sms:${to}?body=${encodeURIComponent(text)}`;
        toast.info("SMS service unavailable — opened your messaging app instead");
      } else {
        toast.success(`Statement sent by SMS to ${to}`);
      }
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "SMS could not be sent");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send statement</DialogTitle>
          <DialogDescription>
            {preview.customer.name} · {periodText} · {f.money(s.closingBalance)}
          </DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as StatementShareChannel)}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="email"><Mail className="mr-2 h-4 w-4" />Email</TabsTrigger>
            <TabsTrigger value="sms"><MessageSquare className="mr-2 h-4 w-4" />SMS</TabsTrigger>
          </TabsList>
          <TabsContent value="email" className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="stmt-email">To</Label>
              <Input id="stmt-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="customer@example.com" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="stmt-msg">Message</Label>
              <Textarea id="stmt-msg" rows={7} value={message} onChange={(e) => setMessage(e.target.value)} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={attachExcel} onCheckedChange={(v) => setAttachExcel(v === true)} />
              Also attach the Excel version
            </label>
            <p className="text-xs text-muted-foreground">The PDF statement is attached automatically.</p>
          </TabsContent>
          <TabsContent value="sms" className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="stmt-phone">Mobile number</Label>
              <Input id="stmt-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+234 803 555 0101" />
              {phone && (
                <p className="text-xs text-muted-foreground">
                  Will send to {toE164(phone, smsCountry) ?? "— invalid number"}
                </p>
              )}
            </div>
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              {smsText} <span className="text-primary">View statement: [secure link]</span>
            </div>
            <p className="text-xs text-muted-foreground">
              The link opens the PDF statement and expires after {LINK_DAYS} days.
            </p>
          </TabsContent>
        </Tabs>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>Cancel</Button>
          <Button onClick={tab === "email" ? handleEmail : handleSms} disabled={sending}>
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            {tab === "email" ? "Send email" : "Send SMS"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
