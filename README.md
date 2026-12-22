# SHELVES

Inventory and purchasing for cafés, restaurants, bars, hotels and groups of outlets. By GULP.

People do three things in SHELVES:

- **Count it.** Count a department's stock. Several people can count the same department at once, and any line left blank is simply not counted.
- **Report it.** Log a breakage, spoilage, spill or loss. Big or sensitive losses wait for a manager.
- **Receive it.** Photograph the supplier's invoice. Claude reads it, and a person checks what actually arrived before anything enters stock.

Every change to stock is written to one append-only ledger. Every action anyone takes appears in the activity feed, and each person sees only the outlets and departments their role allows.

## Run it locally

You need Node 20 or later and Docker. The Supabase CLI comes in through `npx`.

```bash
npm install
cp .env.example .env.local

# Start local Supabase. The services listed after -x are ones SHELVES doesn't use.
npx supabase start -x studio,imgproxy,vector,logflare,edge-runtime,supavisor,postgres-meta,mailpit,realtime
```

`supabase start` prints an anon key and a service role key. Put them in `.env.local`, then:

```bash
npm run db:reset   # apply every migration, then load the demo café
npm run dev        # http://localhost:3000
```

### Demo logins

The demo business is Kaapi House in Bengaluru, priced in rupees. It has a full café in Indiranagar (Coffee, Kitchen, Floor and Housekeeping departments) and a coffee kiosk in HSR Layout. The seed script also creates about a month of deliveries, counts, wastage and price changes. Every demo account uses the password `shelves-demo`. Set `SHELVES_DEMO_LOGINS=1` in `.env.local` to show one-tap shortcuts for them on the sign-in page.

| Login | Who |
|---|---|
| admin@shelves.example | SHELVES admin: creates cafés, owner logins and licences at `/admin` |
| owner@kaapi.example | Meera, owner: sees everything, sets things up |
| manager@kaapi.example | Arjun, Indiranagar outlet manager: approves losses, receives |
| barista@kaapi.example | Priya, Coffee: counts, reports and receives for her department |
| chef@kaapi.example | Ravi, Kitchen |
| floor@kaapi.example | Sana, Floor |
| housekeeping@kaapi.example | Joseph, Housekeeping |
| kiosk@kaapi.example | Kavya, HSR kiosk |

## Selling licences

Nobody can sign up on their own. A café buys a licence, and you hand its owner a login.

1. **Make yourself an admin once:** `npm run make-admin -- <your login ID or email> "Your Name"`. It prints a one-time password.
2. **Create a café** at `/admin`: business name, first outlet, currency, time zone, departments, the owner's name and login ID, and an optional "licensed until" date. You get a one-time password to give the owner.
3. **The owner signs in** and must choose their own password before anything else. They then add their items, and create logins for their own staff under Settings, then People. Staff need no email address: a login ID such as `priya.kaapi` is enough.
4. **If a café stops paying,** suspend it at `/admin`, or let its date pass. Everyone in it is locked out at once, and the database returns none of its data, but nothing is deleted. Reactivating brings everything back.
5. **Forgotten passwords:** owners and managers reset their own staff's passwords under People. You can reset anyone's, including the owner's, from the café's page in `/admin`. Each reset gives a new one-time password.

The rules are enforced in the database, not just hidden in the app:

- Only platform admins can create a café or change a licence.
- Every access check also requires a live licence.
- Owners manage everyone; managers manage only people inside their own outlet or department, and never owners.

Login IDs are stored as addresses under the reserved `.invalid` domain, which can never receive email. Real email addresses work as login IDs too.

**In production,** also switch off sign-ups in your Supabase project: in its Authentication settings, turn off "Allow new users to sign up". The app has no sign-up page, but Supabase would otherwise still accept sign-ups made directly against its API. (Locally this is `enable_signup: false` in `supabase/config.jsonc`.) Such an account would see nothing anyway, since it belongs to no café.

### Reading invoices with Claude

Without a credential, SHELVES still stores every invoice file and blocks duplicate uploads. The person enters the lines by hand.

To have Claude read invoices, add a key to `.env.local` and restart `npm run dev`:

```bash
ANTHROPIC_API_KEY=sk-ant-...
```

The other settings are optional:

- `SHELVES_AI_PROVIDER`: `none` turns reading off and `anthropic` forces it on. Leave it empty to read whenever a credential is present.
- `SHELVES_AI_MODEL`: defaults to `claude-opus-5-5`.
- `SHELVES_AI_EFFORT`: `low`, `medium` (the default) or `high`.

Claude only proposes. It reads the document into a fixed schema, and lines it can't read well are marked as unsure. It may then pick between catalogue items that SHELVES has already shortlisted. A person still has to:

1. confirm or change every item match,
2. enter how much actually arrived and how much was damaged, and
3. press Receive into stock.

Every one of those steps is checked again in the database.

## How it is built

- **Next.js 16** (App Router, server actions), **TypeScript** and **Tailwind 4**. It installs as a PWA.
- **Supabase**: Postgres, Auth and Storage. Invoice files live in a private bucket, one folder per organisation.
- **Licences** on each café, checked by the same database functions that check roles.
- **Row-level security on every table.** The browser never writes stock, values, approvals or activity directly. Those go through `SECURITY DEFINER` functions, which check the caller's role and work out quantities and money themselves.

Structure: **Organisation → Outlet → Department → Location → Item**. A *stock point* is one item kept in one location, and it holds the balance and the weighted average cost.

### The ledger

`stock_movements` is the only record of stock. `app.post_movement` is the only function that writes to it.

- **Append-only.** Updates and deletes are refused by triggers, even for the database owner. A mistake is fixed by a reversing movement that points back to the original.
- **Weighted average cost**, recalculated on every receipt. Each movement records its unit cost, so FIFO can be added later without a schema change.
- **Exact numbers.** Quantities and money are `numeric` throughout. Unit conversions (purchase pack, counting unit, recipe unit) happen in the database.
- **Safe under concurrency.** Every movement carries an idempotency key, so a double tap or a retry never posts twice. Stock points are row-locked, so simultaneous postings never lose an update.

### Counts

A department has one live count session, which everyone counting joins. Lines save as people type; while offline they are kept in the browser and retried. On submit, only counted lines adjust stock. Any delivery or loss posted after a line was counted is carried forward instead of being wiped out. Big differences are flagged, compared against expected usage, and announced in the activity feed.

### Losses

The value of a loss is always worked out in the database. A loss needs approval when it reaches the business's threshold (₹2,000 by default) or involves an item marked sensitive. Nobody can approve their own report, and a rejection needs a note.

### Receiving

1. Upload: a file already uploaded once is refused (by SHA-256).
2. Read: Claude, or manual entry.
3. Match: in this order:
   1. what this supplier's lines were matched to before,
   2. the supplier's code,
   3. a close name match,
   4. Claude choosing between shortlisted items.
4. Review: a person confirms what arrived.
5. Post.

The invoice quantity is never the received quantity: only what physically arrived and was undamaged enters stock, valued net of tax. Shortages, damage, surpluses and substitutions each become their own activity event. Partial deliveries leave the purchase order open. Duplicate invoice numbers from the same supplier are refused, with the numbers normalised before comparing. A posted receipt can only be reversed, never edited.

### Activity feed and alerts

`activity_events` is append-only and idempotent per organisation. Its visibility rules are enforced by row-level security, not by the app. The feed can be filtered and searched, and each event opens in a detail panel. Notification rules decide who hears about what, in the app and through a notification centre.

## Tests

The tests run against the local database and act as real users (role `authenticated` with JWT claims). They cover:

- tenant isolation,
- role visibility,
- append-only enforcement,
- partial and concurrent counts,
- duplicate invoices,
- wrong AI matches,
- partial and damaged deliveries,
- reversals,
- concurrency on the ledger.

The tests share the development database, so run them on a fresh one and reseed afterwards:

```bash
npx supabase db reset
npm test
npm run db:reset
```

## Not in this version

- FIFO costing (the ledger already records what it needs).
- Full offline mode. Counts survive a dropped connection, but nothing else does.
- Recipe-based theoretical usage.
- Supplier ordering by email.
- Billing. Licences are sold outside the app; SHELVES only records whether a café is licensed and until when.
