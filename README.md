# Welcome to your Lovable project

## Project info

**URL**: https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Start the development server with auto-reloading and an instant preview.
npm run dev
```

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## CRA Tax & Remittance connection

The Tax & CRA screens keep an organization ledger in the browser. Filing, balance refresh, and payment release go through `POST /api/cra-gateway` on the same host. In development that route is the Vite server. On eFinsuite it is a Vercel function, `api/cra-gateway.js`, bundled from `server/craGatewayHandler.ts` by `scripts/bundle-cra-gateway.mjs`. Both call the same handler. The `cra-gateway` Supabase function is the same handler for a direct Supabase deploy.

Nothing is marked accepted or paid unless the external service says so:

- EFILE transmit posts GST34, PD7A, or T2 XML to `CRA_EFILE_TRANSMIT_URL` with the firm's EFILE software number and password. The address must be https on `gc.ca` or `canada.ca`. HTTP 200 without a confirmation number stays unaccepted.
- Status checks use `CRA_EFILE_STATUS_URL` and do not post the return again.
- Refresh calls `CRA_CDE_URL` and includes the saved representative name, representative ID, EFILE name, email, mailing address, and telephone. When that setting is empty, the gateway uses the CRA Internet File Transfer application at `https://apps.cra-arc.gc.ca/ebci/njfs/ext/disclaimer`. That application returns HTTP 401 for HTTP Basic authentication, so the gateway does not send the EFILE password to it. A certification-kit enquiry address still uses the firm EFILE number and password. Balances and the connected flag change only when the response includes account data. An Internet File Transfer page without account data leaves the amounts unchanged.
- EFILE transmit puts the EFILE name in the transmitter name and the representative name, email, mailing address, and telephone with the representative ID.
- Release opens a Nomba Checkout limited to cards. The payment stays authorized until Nomba confirms a Visa or Mastercard charge. Creating the checkout link does not mark it paid.

A platform admin can save the firm representative name, representative ID, EFILE name, EFILE number, EFILE password, email, mailing address, and telephone in Admin → Tax & CRA. Those saved values are used for filing, Client Data Enquiry, and remittances. The representative name is the name on the CRA Rep ID. The EFILE name is the name registered with the EFILE number. The email, mailing address, and telephone are the contact CRA has for this representative. Leave a field blank there to keep using the server value below. Do not put a client's CRA password in any of them.

```
CRA_REPRESENTATIVE_NAME=
CRA_REPRESENTATIVE_ID=
CRA_EFILE_NAME=
CRA_EFILE_NUMBER=
CRA_EFILE_PASSWORD=
CRA_CONTACT_EMAIL=
CRA_MAILING_ADDRESS=
CRA_TELEPHONE=
CRA_EFILE_TRANSMIT_URL=
CRA_EFILE_STATUS_URL=
CRA_CDE_URL=
NOMBA_CLIENT_ID=
NOMBA_CLIENT_SECRET=
NOMBA_ACCOUNT_ID=
NOMBA_ENVIRONMENT=live
NOMBA_CALLBACK_URL=
NOMBA_CURRENCY=CAD
```

`NOMBA_ENVIRONMENT=live` uses `https://api.nomba.com`. Any other value uses `https://sandbox.nomba.com`. This Nomba account charges CAD, so leave `NOMBA_CURRENCY=CAD`. Card numbers are entered on Nomba's page, not in eFinsuite. On this desktop, put the live client ID, client secret, and account ID in `Nomba Live Keys.txt` and press Save Nomba Keys. Those values are read by the dev gateway and are not committed.

CRA does not publish a public transmit or Client Data Enquiry URL. An EFILE number and password, issued when the firm registers for EFILE, are not enough by themselves. Leave the three CRA URLs empty until the certification kit provides them. The app then fails closed and names the missing setting. On this desktop, put the number, password, and those addresses in `CRA EFILE.txt` and press Save CRA EFILE. The dev gateway reads that file on each request. The password is not committed and is not shown in the app.

## eFinMoney payments

eFinMoney works the same way here as in eFinAuto. Each organization connects its own eFinMoney account in **Settings → Payments → eFinMoney**. Only an owner, admin, or platform admin can connect or disconnect it. After that, every Pay Now link (`/pay/:id`, which invoices already use) shows **Pay with eFinMoney** when the link currency is CAD, USD, NGN, GHS, KES or ZMW. The customer pays on eFinMoney's hosted page by card, Interac or bank transfer, depending on currency. The money goes to the organization's own eFinMoney wallet, so efinsuite never holds tenant funds.

The `efinmoney-webhook` function records each payment. It marks the payment link paid, inserts a `customer_payments` row, updates the invoice balance and status, and posts Dr Cash / Cr A/R. Repeated deliveries are idempotent. The settings card also shows the connected account's wallet balances and virtual accounts.

Payroll batches with provider `efinmoney` are submitted once (`reference` = the local batch id, line `reference` = `payroll_payment_items.id`), then approved in eFinMoney by the employer (with PIN or auto-approve). eFinMoney pays each employee by bank or mobile money from the employer's wallet in that currency. Signed `payroll.item.paid` / `.failed` webhooks settle the local lines; `payroll.batch.completed` closes the batch. Bank-detail failures leave the other lines alone. Domestic CAD/USD payroll and paying into an employee's eFinMoney wallet are not supported by the partner API. The partner fee is charged to the employer on top of net pay and is stored on the line (`efinmoney_fee`). Choose the asset account that receives the Cr side of the payroll journal entry in Settings → Payments → Payroll settlement account.

- **Edge functions:** `efinmoney` handles connect, status, balances, accounts and disconnect. `efinmoney-payroll` handles payroll settings, submit, sync and cancel. `efinmoney-create-payment-link` is public and makes the hosted eFinMoney page for an open payment link. `efinmoney-webhook` receives the signed payment-link and payroll events. Shared helpers are in `supabase/functions/_shared/efinmoney*.ts` and `payroll_journal.ts`.
- **Tables:** `efinmoney_links` holds the encrypted link token, one row per organization. `efinmoney_link_states` holds the state values for the connect flow. `20261130120000_efinmoney_payroll.sql` adds partner state to `payroll_payment_batches` / `payroll_payment_items` and the `efinmoney_webhook_deliveries` de-duplication table. The `efinmoney_*` columns on `payment_links` come from `20261108120000_efinmoney.sql`, which also adds `efinmoney_available` to `get_public_payment_link`.

Setup:

1. Apply `supabase/migrations/20261108120000_efinmoney.sql` and `supabase/migrations/20261130120000_efinmoney_payroll.sql`.
2. Set the secrets. Reuse the eFinAuto values for the same partner account, or generate a new 32-byte key with `openssl rand -base64 32`:
   ```bash
   supabase secrets set EFINMONEY_API_KEY=efk_live_... EFINMONEY_TOKEN_ENC_KEY=<base64 32-byte key> \
     EFINMONEY_ALLOWED_ORIGINS=https://<app-host>,http://localhost:8080
   ```
3. Deploy:
   ```bash
   supabase functions deploy efinmoney
   supabase functions deploy efinmoney-payroll
   supabase functions deploy efinmoney-create-payment-link --no-verify-jwt
   supabase functions deploy efinmoney-webhook --no-verify-jwt
   ```
4. Register the webhook and store the signing secret it returns:
   ```bash
   BASE=https://dkdnwumllibwdlqbjkwy.supabase.co/functions/v1/partner-api
   curl -X PUT "$BASE/v1/webhook" -H "X-API-Key: $EFINMONEY_API_KEY" -H "Content-Type: application/json" \
     -d '{"url":"https://<project-ref>.supabase.co/functions/v1/efinmoney-webhook"}'
   supabase secrets set EFINMONEY_WEBHOOK_SECRET=whsec_...
   curl -X POST "$BASE/v1/webhook/test" -H "X-API-Key: $EFINMONEY_API_KEY"
   ```
   A partner account has one webhook URL. If eFinAuto already uses this API key, its webhook stops receiving events once you point the URL here. Use a separate partner API key for efinsuite, or skip this step if events should keep going to eFinAuto. Calling `PUT /v1/webhook` again also rotates the secret.
5. To test end to end, connect an organization, open an invoice's Pay Now link, pay a small amount with eFinMoney, and confirm that the invoice shows as paid with a `Customer payment received` journal entry.
6. For payroll, the connection must include the `payroll` scope (reconnect once if it was made before payroll existed). Pick the Payroll settlement account in Settings → Payments. Create a small batch with provider **eFinMoney Wallet**, fix each recipient's country/bank code or mobile-money network on the batch screen, then press **Send to eFinMoney**. The batch shows "Waiting for approval in eFinMoney" until the employer approves; `payroll.item.paid` and `payroll.batch.completed` then settle it. `GET /v1/payroll/batches/{id}` is the source of truth if a webhook is missed — use the Sync status button.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## How can I deploy this project?

Simply open [Lovable](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and click on Share -> Publish.

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/features/custom-domain#custom-domain)
