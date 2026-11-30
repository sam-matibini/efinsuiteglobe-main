-- eFinMoney integration (partner API), ported from eFinAuto.
--
-- 1. Each organization connects its OWN eFinMoney account. The customer link
--    token is stored AES-GCM encrypted (EFINMONEY_TOKEN_ENC_KEY) and only the
--    service role can read it; it never reaches the browser.
-- 2. eFinMoney becomes a payment option on the public /pay/:id page. The payer
--    pays on eFinMoney's hosted page and the money lands in the organization's
--    own eFinMoney wallet. The `efinmoney-webhook` function records the
--    payment against the invoice.

-- ---------------------------------------------------------------------------
-- Per-organization connection
-- ---------------------------------------------------------------------------
create table if not exists public.efinmoney_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  external_ref text,
  link_id text,
  access_token_enc text,
  scopes text[],
  account_type text,
  account_name text,
  account_legal_name text,
  account_country text,
  status text not null default 'disconnected' check (status in ('connected', 'disconnected')),
  connected_at timestamptz,
  last_synced_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id)
);

-- One-time OAuth-style `state` values for the connect flow.
create table if not exists public.efinmoney_link_states (
  state text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  redirect_uri text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_efinmoney_link_states_expires_at
  on public.efinmoney_link_states (expires_at);

-- Service role only: the edge functions are the sole readers/writers.
alter table public.efinmoney_links enable row level security;
alter table public.efinmoney_link_states enable row level security;
revoke all on public.efinmoney_links from anon, authenticated;
revoke all on public.efinmoney_link_states from anon, authenticated;

create or replace function public.set_updated_at_efinmoney()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_efinmoney_links_updated_at on public.efinmoney_links;
create trigger trg_efinmoney_links_updated_at
  before update on public.efinmoney_links
  for each row
  execute function public.set_updated_at_efinmoney();

-- ---------------------------------------------------------------------------
-- eFinMoney hosted checkout on existing payment links
-- ---------------------------------------------------------------------------
alter table public.payment_links
  add column if not exists efinmoney_link_id text,
  add column if not exists efinmoney_short_code text,
  add column if not exists efinmoney_url text,
  add column if not exists efinmoney_expires_at timestamptz;

create unique index if not exists payment_links_efinmoney_link_id_key
  on public.payment_links (efinmoney_link_id);

-- ---------------------------------------------------------------------------
-- Public payment link lookup: add `efinmoney_available` so the Pay page can
-- offer eFinMoney when the organization is connected and the currency is one
-- eFinMoney payment links accept. The return type changes, so drop first.
-- ---------------------------------------------------------------------------
drop function if exists public.get_public_payment_link(uuid);

create function public.get_public_payment_link(p_id uuid)
 returns table(
   id uuid,
   reference text,
   amount numeric,
   currency text,
   description text,
   status text,
   payment_method text,
   hosted_url text,
   expires_at timestamp with time zone,
   organization_id uuid,
   instant_payment boolean,
   instant_method text,
   card_provider text,
   square_checkout_url text,
   efinmoney_available boolean
 )
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select pl.id, pl.reference, pl.amount, pl.currency, pl.description, pl.status,
         pl.payment_method, pl.hosted_url, pl.expires_at, pl.organization_id,
         pl.instant_payment, pl.instant_method,
         case
           when coalesce((o.efinconnect_preferences -> 'payoutProviders' ->> 'square')::boolean, false)
             then 'square'
           else 'paysafe'
         end as card_provider,
         pl.square_checkout_url,
         (
           upper(coalesce(pl.currency, 'CAD')) in ('CAD', 'USD', 'GHS', 'KES', 'ZMW', 'NGN')
           and exists (
             select 1 from public.efinmoney_links el
             where el.organization_id = pl.organization_id
               and el.status = 'connected'
               and el.access_token_enc is not null
           )
         ) as efinmoney_available
  from public.payment_links pl
  join public.organizations o on o.id = pl.organization_id
  where pl.id = p_id and pl.status = 'open';
$function$;

grant execute on function public.get_public_payment_link(uuid) to anon, authenticated;
