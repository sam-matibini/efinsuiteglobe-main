-- eFinMoney payroll rail.
--
-- A payroll batch is submitted to the eFinMoney partner API using the local
-- batch id as the idempotent reference and each payroll_payment_items.id as
-- the line reference. The partner's batch/status is mirrored here; signed
-- webhooks are the source of truth for line settlement.

-- ---------------------------------------------------------------------------
-- Batch: partner state
-- ---------------------------------------------------------------------------
alter table public.payroll_payment_batches
  add column if not exists efinmoney_batch_id text,
  add column if not exists efinmoney_status text,
  add column if not exists efinmoney_totals jsonb not null default '[]'::jsonb,
  add column if not exists efinmoney_approval_mode text,
  add column if not exists efinmoney_error text,
  add column if not exists efinmoney_error_code text,
  add column if not exists efinmoney_submitted_at timestamptz,
  add column if not exists efinmoney_approved_at timestamptz,
  add column if not exists efinmoney_completed_at timestamptz,
  add column if not exists efinmoney_last_event_at timestamptz,
  add column if not exists efinmoney_last_synced_at timestamptz;

create index if not exists idx_payroll_batches_efinmoney_batch_id
  on public.payroll_payment_batches (efinmoney_batch_id)
  where efinmoney_batch_id is not null;

-- ---------------------------------------------------------------------------
-- Item: recipient details + settlement state
-- ---------------------------------------------------------------------------
alter table public.payroll_payment_items
  add column if not exists efinmoney_item_id text,
  add column if not exists efinmoney_status text,
  add column if not exists efinmoney_fee numeric(15, 2),
  add column if not exists fee_is_final boolean not null default false,
  add column if not exists paid_at timestamptz,
  add column if not exists country text,
  add column if not exists payout_method text
    check (payout_method is null or payout_method in ('bank', 'mobile_money')),
  add column if not exists bank_code text,
  add column if not exists bank_name text,
  add column if not exists mobile_network text,
  add column if not exists payout_phone text,
  add column if not exists employee_ref text;

create index if not exists idx_payroll_items_efinmoney_item_id
  on public.payroll_payment_items (efinmoney_item_id)
  where efinmoney_item_id is not null;

-- ---------------------------------------------------------------------------
-- Webhook de-duplication. eFinMoney retries and can deliver events out of
-- order; X-Efin-Delivery is unique. Service role only, like efinmoney_links.
-- ---------------------------------------------------------------------------
create table if not exists public.efinmoney_webhook_deliveries (
  delivery_id text primary key,
  event_type text not null,
  event_created_at timestamptz,
  batch_id uuid references public.payroll_payment_batches(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);

alter table public.efinmoney_webhook_deliveries enable row level security;
revoke all on public.efinmoney_webhook_deliveries from anon, authenticated;

comment on column public.payroll_payment_batches.efinmoney_status is
  'Status reported by the eFinMoney partner API (awaiting_approval, approved, processing, completed, partially_completed, failed, rejected, cancelled).';
comment on column public.payroll_payment_items.efinmoney_item_id is
  'eFinMoney line id; the local item id is sent as the idempotent line reference.';
