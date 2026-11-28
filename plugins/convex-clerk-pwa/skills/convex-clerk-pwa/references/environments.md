# Two stages: prototype first, production when it's ready

Every app starts as a **prototype**. It runs on a `dev` branch, deployed to
a Vercel preview, using the Convex dev deployment and the Clerk development
instance. It goes to **production** only when the user says so, after the
agent has explained what promotion changes. Production needs things a
prototype doesn't: a domain the user owns, a separate set of user accounts,
and an empty database. Those are the user's decisions, so the agent never
promotes on its own initiative.

| | Prototype | Production |
|---|---|---|
| Git branch | `dev` (feature branches merge into it) | `main` |
| URL | the Vercel branch URL, `<project>-git-dev-<team>.vercel.app` | the user's own domain, e.g. `app.example.com` |
| Who can open it | Vercel team members, plus anyone given a Shareable Link | everyone |
| Vercel environment | Preview | Production |
| Convex | the project's **dev** deployment (the same one `npx convex dev` uses) | the **production** deployment, with its own data and env vars |
| Clerk | **development** instance (`pk_test_`) | **production** instance (`pk_live_`) |
| Data | demo and test data; can be wiped at any time | real data; never wiped, never signed in to for testing |

## Facts that shape this

These were checked against the vendors' docs:

**Clerk**
- Development instances work on `*.vercel.app` preview URLs. Production keys
  don't: "it's currently not possible to use Clerk production API keys with
  your host's provided preview domain". A production instance must be tied
  to a domain the user owns, and they must add Clerk's DNS records to it.
  DNS can take up to 48 hours to propagate.
- Development instances are "capped at 100 users". Email templates carry a
  development prefix, and Google sign-in uses Clerk's shared OAuth
  credentials. Production needs the user's own OAuth credentials for each
  social provider.
- A production instance "starts with" no users. Settings can be cloned from
  dev, but "SSO connections, Integrations, and Paths settings do not copy
  over".

**Convex**
- `npx convex deploy` deploys to whichever deployment its `CONVEX_DEPLOY_KEY`
  names. With a **development** deploy key it deploys to the dev deployment
  and still injects `VITE_CONVEX_URL` into `--cmd`. So one build command
  serves both stages: Vercel hands Preview builds the dev key and Production
  builds the prod key.

**Vercel**
- Previews are behind Vercel Authentication by default (Standard
  Protection). Shareable Links, available on every plan, let people without
  a Vercel account open a branch's latest deployment.

## Setting up the prototype stage

1. **Develop locally against dev.** `npx convex dev` uses the dev deployment.
   `.env.local` holds the Clerk dev publishable key, and the dev deployment
   holds `CLERK_JWT_ISSUER_DOMAIN` (the dev issuer) and the VAPID keys.
2. **Keep one build command for both stages** in `vercel.json`:
   `npx convex deploy --cmd 'pnpm build'`.
3. **Give Preview builds a dev deploy key.** Create it and store it without
   printing it:
   ```bash
   key=$(npx convex deployment token create vercel-preview \
     --deployment <dev-deployment-name> 2>/dev/null | grep -E '^dev:' | tail -1)
   [ -n "$key" ] && printf %s "$key" | vercel env add CONVEX_DEPLOY_KEY preview --sensitive --yes
   unset key
   ```
   The dev deployment name is the part after `dev:` in `.env.local`'s
   `CONVEX_DEPLOYMENT`.
4. **Add the frontend vars for Preview:**
   - `VITE_CLERK_PUBLISHABLE_KEY` (the `pk_test_` key)
   - `VITE_VAPID_PUBLIC_KEY`

   (`vercel env add NAME preview`)
5. **Push the branch:** `git switch -c dev && git push -u origin dev`.
6. **Verify the build used the dev backend.** Don't assume it:
   ```bash
   vercel ls <project>                       # find the Preview deployment
   vercel inspect <deployment-url> --logs | grep -A2 'Deploying code to deployment'
   # expect: [Development] … <dev-deployment-name>
   vercel curl / --deployment https://<project>-git-dev-<team>.vercel.app | grep -o 'assets/index-[^"]*\.js'
   vercel curl /assets/index-<hash>.js --deployment https://<project>-git-dev-<team>.vercel.app \
     | grep -c <dev-deployment-name>         # > 0, and 0 for the prod deployment name
   ```
   `vercel curl` gets past the preview's login wall for you.
7. **Share it.** Give the user the branch URL. For testers without a Vercel
   account, create a Shareable Link from the deployment's **Share** menu in
   the Vercel dashboard, and revoke it when testing ends. Don't turn off
   protection for the whole project.

On the prototype stage, signed-in testing with the shared test account is
fine, because it only touches dev data. Never sign in to production to test.

### Until promotion

- **Work on `dev`.** Leave `main` at the initial scaffold. There is no
  Production deploy key yet, so a production build fails. That failure is
  the reminder that production isn't set up.
- **The dev backend is shared.** Local `npx convex dev` and every Preview
  build all push functions to the same dev deployment, and the last push
  wins. Keep one prototype branch active at a time. If several branches need
  their own backends at once, switch Preview to a Convex *preview* deploy
  key. That gives each branch a fresh, empty backend, which you seed with
  `--preview-run`.

## Offering promotion

Offer promotion when one of these happens:

- the prototype meets the goal
- the user says it's done or ready
- the user wants real people (not testers) to use it

Explain first, in plain words, and wait for a clear yes. Fill in this
template with the app's specifics:

> The prototype is working at `<branch URL>`. Moving it to production means:
>
> 1. **Its own address.** It moves from the long preview address to a domain
>    you own, such as `app.example.com`. Clerk's production mode only works on
>    your own domain, so you'll need one (a subdomain of a domain you already
>    have is fine). You'll also add about five DNS records that Clerk gives
>    you, and those can take up to two days to take effect.
> 2. **New accounts.** Production sign-in is a separate system that starts
>    empty. Everyone signs up again, including you. Prototype accounts stay
>    behind. Google sign-in needs your own Google OAuth app, because Clerk's
>    shared one only works in development.
> 3. **A clean database.** Production has its own empty database. The
>    prototype's demo data stays on the prototype. Real data can be copied
>    across if you want it.
> 4. **Settings set again.** The secrets (sign-in, push notifications) are
>    set once more for production.
> 5. **Two versions from then on.** New work happens on the prototype first.
>    You check it there, and a release copies it to production. Database
>    changes have to keep working with the previous version for a while,
>    because installed phones update about a minute after a release.
> 6. **Cost.** The free tiers of Clerk, Convex and Vercel cover a small team.
>    A domain costs about $10–15 a year if you don't have one.
>
> I'll do the setup and the release. You'll need to:
> - pick the domain and add its DNS records
> - create the Clerk production instance and its Google OAuth app
>
> I'll walk you through both. Want to go ahead?

If the user doesn't want a domain yet, the prototype can keep serving them.
Tell them plainly what that means: the 100-user cap, development-mode
emails, and the preview login wall (or Shareable Links).

## Promotion checklist (after the user says yes)

The user does these steps, with the agent preparing everything around them:

1. **Pick a domain** (or a subdomain of one they own).
2. **Add the DNS records.** The agent creates the Clerk production instance
   itself, the same API call `clerk deploy` makes (the wizard needs a
   terminal, so the agent can't run it), and gets the records back:
   ```bash
   clerk api --platform /platform/applications/<app_id>/instances \
     -d '{"domain":"<domain>","environment_type":"production","clone_instance_id":"<dev_ins_id>"}' --dry-run
   # then again with --yes, saving the output to a private temp file. It holds
   # the secret key, so read only .id, .publishable_key and
   # .active_domain.dns_targets, then delete the file.
   ```
   That's 5 CNAMEs (`clerk.`, `accounts.`, `clkmail.`, `clk._domainkey.`,
   `clk2._domainkey.`) plus a `_dmarc.` TXT record, and the Vercel CNAME
   from `vercel domains verify <domain>`. Give the user one table with every
   record. Many DNS panels (Squarespace, GoDaddy) want the host without the
   root domain, e.g. `clerk.amb` for `clerk.amb.example.com`. On Cloudflare,
   set them to "DNS only". Check the records yourself with
   `dig +short CNAME <host> @<the domain's nameserver>`, then
   `clerk deploy status --mode agent` until DNS, SSL and mail are all
   `complete` (SSL follows DNS within minutes).
   The clone copies the sign-in settings and the `convex` JWT template.
   Check the template with `clerk api /jwt_templates --instance <prod_ins_id>`.
   `--instance prod` fails until the repo is re-linked, so pass the instance id.
3. **Google OAuth client** (or whichever providers dev uses; see
   `clerk config pull --instance dev`). In Google Cloud: Google Auth Platform →
   *Get started* (app name, External audience) → *Clients → Create client* →
   Web application, origin `https://<domain>`, redirect URI
   `https://clerk.<domain>/v1/oauth_callback` → *Audience → Publish app*.
   The user may hand over the downloaded `client_secret_….json`. Read only
   `.web.client_id`, the origins and the redirect URIs from it, and pipe the
   secret straight into `clerk config patch --instance <prod_ins_id> --file`
   (built with `jq` in a `umask 077` temp file). Don't print a `--dry-run`
   of it, because the diff shows the secret.
There's no key to hand over. The instance-creation response already holds
the `pk_live_` publishable key, which is public. The app needs the secret key
only if it calls Clerk's backend API. Collect any secret with a secret
prompt, never through chat.

The agent does these steps:

1. Set the Convex production env:
   - `npx convex env set --prod CLERK_JWT_ISSUER_DOMAIN https://clerk.<domain>`
   - the VAPID keys with `--prod`
   - any other server-side secrets
2. Create a production deploy key and store it for Production only:
   ```bash
   key=$(npx convex deployment token create vercel-prod --prod 2>/dev/null | grep -E '^prod:' | tail -1)
   [ -n "$key" ] && printf %s "$key" | vercel env add CONVEX_DEPLOY_KEY production --sensitive --yes
   unset key
   ```
3. Set the Production frontend vars:
   - `VITE_CLERK_PUBLISHABLE_KEY` (the `pk_live_` key)
   - `VITE_VAPID_PUBLIC_KEY`

   Preview keeps `pk_test_` and the dev deploy key.
4. Add the domain to the Vercel project (`vercel domains add <domain>
   <project>`). Do this before step 2 of the user's part, so its CNAME goes
   in the same table.
   - **Move the old address.** Clerk production doesn't work on
     `*.vercel.app`, so send the old production hostname to the new domain
     with a `location.replace` at the top of `main.tsx`, guarded by the exact
     hostname.
   - **Don't use a Vercel redirect for this.** An installed PWA serves `/`
     from its service-worker cache, so a server redirect never reaches it.
     Redirecting `index.html` would also make the worker's precache, and so
     its update, fail.
5. Release: merge `dev` into `main` (see "Releasing through a dev → main
   flow" in `deploy-vercel.md`).
   - The production build log must show the **production** deployment.
   - Then run `scripts/prod-smoke.mjs --url https://<domain> --convex
     <prod-deployment-name>`.
6. Don't seed demo data on production. If the app has a first-admin claim,
   the **owner** signs up on production and claims it, never the test
   account.
7. Tell the user the new address. Prototype accounts don't work there, so
   everyone signs up fresh.

After promotion, `dev` stays the prototype stage for the next feature, and
each release is a `dev` → `main` merge.

## Retrofitting an app that skipped the prototype stage

An app that deploys `main` to a `*.vercel.app` address with a `pk_test_`
key is still a prototype, whatever its branch is called. Set up the
prototype stage as above (a `dev` branch and Preview's dev deploy key)
without touching `main`. Then make the promotion offer.

Ask what's in the existing production Convex database before planning the
release. It may hold demo data to wipe, or real data to keep.

**Stored Clerk user ids break at the switch.** The production instance
issues new user ids, so any row that stores a development `identity.subject`
(e.g. `members.clerk_user_id`) now points at an account that no longer
exists. If the app falls back to an email match only for unlinked rows,
those people are locked out. Before releasing, add a one-off internal
mutation that dry-runs by default and does one of two things:

- **relink:** clear the stored ids so everyone re-links by email
- **fresh:** delete the demo people and their data, keeping reference data
  such as catalogs

Order the cutover like this:

1. set the prod issuer (the old site stops authenticating from here)
2. set the `pk_live_` key
3. merge, so the new site goes live
4. run the mutation. Running it earlier lets old-site sessions re-link to
   development ids.
