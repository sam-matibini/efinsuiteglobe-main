import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentOrganization } from "@/hooks/useOrganization";
import type {
  StatementCreditNote,
  StatementInvoice,
  StatementPayment,
} from "@/lib/sales/customerStatement";

export interface CustomerStatementData {
  invoices: StatementInvoice[];
  payments: StatementPayment[];
  creditNotes: StatementCreditNote[];
}

/**
 * Loads every invoice, payment and credit note for one customer. The whole
 * history is needed: the opening balance is everything before the period.
 */
export function useCustomerStatementData(customerId: string | null | undefined) {
  const { organization } = useCurrentOrganization();
  const orgId = organization?.id;

  return useQuery({
    queryKey: ["customer-statement", orgId, customerId],
    enabled: !!orgId && !!customerId,
    queryFn: async (): Promise<CustomerStatementData> => {
      const [inv, pay, cn] = await Promise.all([
        supabase
          .from("invoices")
          .select(
            "id, invoice_number, invoice_date, due_date, total, amount_paid, balance_due, currency, status, deleted_at, paid_at, updated_at, order_number, subject",
          )
          .eq("organization_id", orgId!)
          .eq("customer_id", customerId!)
          .order("invoice_date"),
        supabase
          .from("customer_payments")
          .select("id, payment_date, amount, invoice_id, reference, payment_method")
          .eq("organization_id", orgId!)
          .eq("customer_id", customerId!)
          .order("payment_date"),
        supabase
          .from("credit_notes")
          .select(
            "id, credit_note_number, credit_note_date, total, amount_applied, balance_remaining, currency, status, invoice_id, reason",
          )
          .eq("organization_id", orgId!)
          .eq("customer_id", customerId!)
          .order("credit_note_date"),
      ]);
      if (inv.error) throw inv.error;
      if (pay.error) throw pay.error;
      if (cn.error) throw cn.error;
      return {
        invoices: (inv.data ?? []) as StatementInvoice[],
        payments: (pay.data ?? []) as StatementPayment[],
        creditNotes: (cn.data ?? []) as StatementCreditNote[],
      };
    },
  });
}
