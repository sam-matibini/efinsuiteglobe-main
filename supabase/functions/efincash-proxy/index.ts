import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { unwrap, mapAccountFields } from '../_shared/efincash.ts';



const EFINCASH_URL = 'https://efincash.lenhub.net';

const CreateSchema = z.object({
  organization_id: z.string().uuid(),
  currency: z.string().min(1).max(10),
  email: z.string().email(),
  first_name: z.string().min(1).max(100).nullable().optional(),
  last_name: z.string().min(1).max(100).nullable().optional(),
  bvn_or_nin: z.string().max(50).nullable().optional(),
});

Deno.serve(async (req) => {
  console.log('[efincash-proxy] incoming request', { method: req.method });
  if (req.method === 'OPTIONS') {
    console.log('[efincash-proxy] preflight -> 200');
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      console.log('[efincash-proxy] missing bearer token -> 401');
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const apiKey = Deno.env.get('EFINCASH_API_KEY');
    if (!apiKey) {
      console.error('[efincash-proxy] EFINCASH_API_KEY not configured -> 500');
      return new Response(JSON.stringify({ error: 'EFINCASH_API_KEY not configured' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const token = authHeader.replace('Bearer ', '');
    const { data: claims, error: claimsErr } = await userClient.auth.getClaims(token);
    if (claimsErr || !claims?.claims?.sub) {
      console.log('[efincash-proxy] invalid token -> 401', claimsErr?.message ?? 'no subject claim');
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const userId = claims.claims.sub as string;

    const body = await req.json();
    const parsed = CreateSchema.safeParse(body);
    if (!parsed.success) {
      console.log('[efincash-proxy] validation failed -> 400', parsed.error.flatten().fieldErrors);
      return new Response(
        JSON.stringify({ error: parsed.error.flatten().fieldErrors }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }
    const input = parsed.data;

    const admin = createClient(supabaseUrl, serviceKey);

    // Verify the caller can manage this org: org admin/owner, or a platform admin
    // (global `admin` role in user_roles) — platform admins can open any org.
    const { data: isOrgAdmin, error: roleErr } = await admin.rpc('is_org_admin_or_owner', {
      p_user_id: userId, p_org_id: input.organization_id,
    });
    if (roleErr) {
      console.error('[efincash-proxy] org admin check failed', { user_id: userId, organization_id: input.organization_id, error: roleErr.message });
    }

    let isPlatformAdmin = false;
    if (isOrgAdmin !== true) {
      const { data: adminRole, error: adminRoleErr } = await admin.rpc('has_role', {
        _user_id: userId, _role: 'admin',
      });
      if (adminRoleErr) {
        console.error('[efincash-proxy] platform admin check failed', { user_id: userId, error: adminRoleErr.message });
      }
      isPlatformAdmin = adminRole === true;
    }

    if (isOrgAdmin !== true && !isPlatformAdmin) {
      console.log('[efincash-proxy] forbidden (org admin or platform admin required) -> 403', {
        user_id: userId, organization_id: input.organization_id, is_org_admin: isOrgAdmin === true, is_platform_admin: isPlatformAdmin,
      });
      return new Response(JSON.stringify({ error: 'Forbidden: organization admin or platform admin required' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Prevent duplicates per (org, currency). A failed row is retryable and is
    // reused below instead of blocking the request.
    const { data: existing } = await admin
      .from('virtual_accounts')
      .select('id, status')
      .eq('organization_id', input.organization_id)
      .eq('currency', input.currency)
      .maybeSingle();
    if (existing && existing.status !== 'failed') {
      console.log('[efincash-proxy] duplicate virtual account -> 409', {
        organization_id: input.organization_id, currency: input.currency, existing_id: existing.id, existing_status: existing.status,
      });
      return new Response(
        JSON.stringify({ error: `A ${input.currency} virtual account already exists for this organization.` }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // --- eFinCash auth ---
    let accessToken = '';
    try {
      const resp = await fetch(`${EFINCASH_URL}/v1/flutterwave/auth/user_api/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_key: apiKey }),
      });
      const authStatus = resp.status;
      const text = await resp.text();
      try {
        const data = JSON.parse(text);
        accessToken = data?.key ?? '';
      } catch {
        console.error('[efincash-proxy] auth response not JSON -> 502', {
          provider_status: authStatus, body: text.slice(0, 500),
        });
        return new Response(JSON.stringify({ error: `[ERROR] Failed to parse access token response: ${text}` }), {
          status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!accessToken) {
        console.error('[efincash-proxy] auth returned no access key -> 502', {
          provider_status: authStatus, body: text.slice(0, 500),
        });
        return new Response(JSON.stringify({ error: 'eFinCash auth did not return an access key' }), {
          status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    } catch (e) {
      console.error('[efincash-proxy] auth request failed -> 502', (e as Error).message);
      return new Response(JSON.stringify({ error: `[ERROR] ${(e as Error).message}` }), {
        status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // eFinCash virtual accounts take the token from /auth/user_api/ as
    // `user_key` (verified: random/dummy keys get 400 {"message":"Unauthorized"},
    // while this token reaches their DB layer). Body is flat:
    // StaticVirtualSchema = { user_key, currency, email, bvn_or_nin?, first_name?, last_name? }.
    const createAuth = { user_key: accessToken, mode: 'user_key=access_token' };

    // Insert a pending row, or reuse the failed row so the unique
    // (organization_id, currency) index doesn't block a retry.
    let row: any = null;
    if (existing) {
      const { data: reused, error: resetErr } = await admin
        .from('virtual_accounts')
        .update({
          created_by: userId,
          provider: 'efincash',
          email: input.email,
          first_name: input.first_name ?? null,
          last_name: input.last_name ?? null,
          bvn_or_nin: input.bvn_or_nin ?? null,
          status: 'pending',
          account_number: null,
          bank_name: null,
          account_name: null,
          provider_account_id: null,
          raw_response: null,
        })
        .eq('id', existing.id)
        .select()
        .single();
      if (resetErr || !reused) {
        console.error('[efincash-proxy] failed row reset failed -> 500', {
          organization_id: input.organization_id, currency: input.currency, existing_id: existing.id, error: resetErr?.message ?? 'no row returned',
        });
        return new Response(JSON.stringify({ error: resetErr?.message ?? 'Reset failed' }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      row = reused;
      console.log('[efincash-proxy] retrying failed virtual account', { virtual_account_id: existing.id });
    } else {
      const { data: inserted, error: insertErr } = await admin
        .from('virtual_accounts')
        .insert({
          organization_id: input.organization_id,
          created_by: userId,
          provider: 'efincash',
          currency: input.currency,
          email: input.email,
          first_name: input.first_name ?? null,
          last_name: input.last_name ?? null,
          bvn_or_nin: input.bvn_or_nin ?? null,
          status: 'pending',
        })
        .select()
        .single();
      if (insertErr || !inserted) {
        console.error('[efincash-proxy] pending insert failed -> 500', {
          organization_id: input.organization_id, currency: input.currency, error: insertErr?.message ?? 'no row returned',
        });
        return new Response(JSON.stringify({ error: insertErr?.message ?? 'Insert failed' }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      row = inserted;
    }

    // Create the virtual account with the credential eFinCash accepted.
    const payload = {
      currency: input.currency,
      email: input.email,
      bvn_or_nin: input.bvn_or_nin ?? null,
      first_name: input.first_name ?? null,
      last_name: input.last_name ?? null,
    };

    let providerJson: any = null;
    let providerStatus = 0;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const resp = await fetch(`${EFINCASH_URL}/v1/flutterwave/flutter/permant/virtual/`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...payload, user_key: createAuth.user_key }),
      });
      providerStatus = resp.status;
      const text = await resp.text();
      try { providerJson = JSON.parse(text); } catch { providerJson = { raw: text }; }
    } catch (e) {
      providerJson = { error: (e as Error).message };
    }

    const httpOk = providerStatus >= 200 && providerStatus < 300;
    const { d, outerOk } = unwrap(providerJson);
    const fields = mapAccountFields(d, {
      first_name: input.first_name,
      last_name: input.last_name,
    });
    const success = httpOk && outerOk && !!fields.account_number;
    const status = success
      ? (fields.status_raw === 'active' ? 'active' : 'active')
      : (httpOk && outerOk ? 'pending' : 'failed');

    const rawMessage = providerJson?.message ?? providerJson?.error ?? null;
    const providerMessage = rawMessage == null
      ? null
      : typeof rawMessage === 'string' ? rawMessage : JSON.stringify(rawMessage);

    // 5xx means eFinCash is reachable but failing (e.g. their DB is down), so
    // report it as a retryable outage rather than a rejected request.
    const responseStatus = success ? 200 : (providerStatus >= 500 ? 503 : 502);

    const { data: updated } = await admin
      .from('virtual_accounts')
      .update({
        status,
        account_number: fields.account_number,
        bank_name: fields.bank_name,
        account_name: fields.account_name,
        provider_account_id: fields.provider_account_id,
        currency: fields.currency ?? input.currency,
        raw_response: providerJson,
      })
      .eq('id', row.id)
      .select()
      .single();

    console.log('[efincash-proxy] create finished', {
      success,
      status,
      http_status: responseStatus,
      auth_mode: createAuth.mode,
      provider_status: providerStatus,
      provider_message: providerMessage,
      organization_id: input.organization_id,
      currency: fields.currency ?? input.currency,
      account_number: fields.account_number,
      bank_name: fields.bank_name,
    });

    return new Response(
      JSON.stringify({
        success,
        error: success ? null : (providerMessage ?? 'eFinCash did not return an account'),
        virtual_account: updated ?? row,
        provider_status: providerStatus,
        provider_message: providerMessage,
        provider_response: providerJson,
      }),
      { status: responseStatus, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (e) {
    console.error('[efincash-proxy] unhandled error -> 500', (e as Error).message);
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
