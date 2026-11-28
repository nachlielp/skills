# Convex patterns for an installed PWA

Four backend rules that come from running this stack in production. Read
this before changing a schema, a validator, a delete/undo path, a query
that fetches one document by id, or any code that writes without a user
action (section 4).

## 1. Every backend change must work with the previous client

An installed PWA keeps running the bundle it already has until its service
worker picks up the new build and reloads it. An open tab reloads within
about a minute. A home-screen app that was closed reloads only on its next
launch. Even with `convex deploy --cmd` keeping the two in lockstep, the new
functions will serve old clients for a while. If the functions deploy
separately from the frontend, that window starts before the frontend
deploys.

Make changes in two steps: expand the backend first, then contract it a
release later.

| Change | Safe way |
|---|---|
| New schema field | `v.optional(...)`. Existing rows lack it, and old clients never send it. |
| New argument | Optional, with the old behaviour when it's missing. |
| Retiring an enum value a client sends (e.g. a filter `module: "tasks"`) | Keep accepting the literal in the args validator and return an empty result, with a comment saying why. Drop it a release later. |
| Removing or renaming a function | Add the new one, ship the client that calls it, and remove the old one a release later. An old client calling a missing function throws. |
| Return shape | Adding fields is safe because old clients ignore them. Removing or retyping a field an old client reads is not. |
| Making a field required | Backfill first with an internal mutation, then tighten the validator. Convex rejects the schema push if any row fails. |

Before a release, check whether the backend changed at all:

```bash
git fetch origin
git log --oneline origin/main..origin/dev
git diff --stat origin/main origin/dev -- convex/
```

If the diff is empty, the release is frontend-only and needs no Convex
deploy.

## 2. Undo must restore denormalized "last_*" fields

Parents often cache a value from their newest child, for example
`cars.last_maintenance_mileage`, so lists don't have to scan the children.
Deleting the newest child must put the old value back. Recomputing it from
the remaining children fails when none remain: the original value came from
the parent's own baseline (set at creation), not from a child.

Snapshot the parent's value onto the child at insert time, and fall back to
that snapshot on delete:

```ts
// schema: child entries carry what they replaced
maintenance: v.array(v.object({
  date: v.string(),
  mileage: v.number(),
  // The car's last_maintenance_* before this entry, so undo can restore it.
  previous: v.optional(v.object({ date: v.string(), mileage: v.number() })),
})),

// add
const entry = { ...args, previous: { date: car.last_maintenance_date, mileage: car.last_maintenance_mileage } };

// delete
const remaining = car.maintenance.filter((_, i) => i !== args.index);
const latest =
  [...remaining].sort((a, b) => a.date.localeCompare(b.date)).at(-1) ??
  car.maintenance[args.index].previous;
```

`previous` is optional (rule 1), so rows logged before the change still
fall back to the old behaviour.

Test it: create the parent with a baseline, add one child, undo it, and
assert the baseline is back. Also check any derived query that reads the
field (an odometer default, a "next due" date).

## 3. By-id reads return `null` for missing or foreign documents

A query that takes an id from the client, such as `getWorkout({ workout_id })`
behind a detail sheet, must check ownership. When the document is missing,
deleted, or belongs to someone else, it returns `null`. It doesn't throw:
the client renders `null` as "This was deleted.", and a thrown error would
crash the component through the error boundary. Ids show up in URLs and
logs, so never trust them.

```ts
export const getWorkout = query({
  args: { workout_id: v.id("workouts") },
  returns: v.union(v.null(), v.object({ /* ... */ })),
  handler: async (ctx, args) => {
    const userId = await getUserId(ctx);
    const workout = await ctx.db.get(args.workout_id);
    if (!workout || workout.user_id !== userId) return null;
    // ...
  },
});
```

Pair every such query with a `convex-test` test covering both the owner and
a stranger:

```ts
test("returns the workout to its owner and null to anyone else", async () => {
  const t = setupTest();
  const owner = await withTestUser(t);
  const stranger = await withTestUser(t);
  const id = await seedWorkout(owner.asUser);
  expect(await owner.asUser.query(api.workout.getWorkout, { workout_id: id })).not.toBeNull();
  expect(await stranger.asUser.query(api.workout.getWorkout, { workout_id: id })).toBeNull();
});
```

For date-dependent logic ("due today", "last 7 days"), pin the clock with
`vi.useFakeTimers(); vi.setSystemTime(...)` in `beforeEach`, and restore it
in `afterEach`.

## 4. No write loops: data arriving never triggers a write

Convex queries are live. When code writes because a query result changed,
the write re-runs that query for every subscribed client, the new result
fires the code again, and the app is in a loop. With two clients that hold
different values it never settles. A real case: two devices each synced
the Clerk profile picture into Convex from a `useEffect` on the user
record. Their picture URLs differed, so each overwrite woke the other
device, which wrote its own URL back. It ran unattended in open tabs until
the Convex usage quota was gone. Each round costs a mutation plus a query
re-run and the bandwidth to push the result to every connected client.

**Rules:**

1. **A user action triggers every write**: `onClick`, `onSubmit`, or a
   confirm button. Never trigger one from render, or from a `useEffect`
   whose dependencies include query data. Never write on each keystroke.
   Save on confirm, on blur, or after a pause in the user's input (a
   debounce of about 1s), so that a burst of clicks becomes one write. A
   debounced save has three requirements:
   - It sends any pending value when the component unmounts and on
     `pagehide`.
   - It ignores "not found" errors from a row a teammate deleted meanwhile.
   - It never re-arms itself because a query result changed.
2. **An automatic write must converge.** The one-time kind (link an account
   on first sign-in, store a profile) needs all three of these:
   - **A trigger the write itself turns off.** For example, `!linked` is
     no longer true after linking. A change in the data never qualifies.
     Guard it with a `useRef`, so it runs at most once per mount even if
     the server keeps the condition true.
   - **Server-side compare.** The mutation reads the stored value and
     returns without writing when nothing changed. A patch that writes the
     same value still re-runs every subscribed query.
   - **One source per field.** Take the values from `ctx.auth`
     (`identity.name`, `identity.pictureUrl`), never from mutation args.
     Then two clients can't send different versions of the same field.
     Better still, don't copy volatile Clerk fields at all: render
     `useUser().imageUrl` on the client, and store a picture only if other
     users must see it.
3. **No self-sustaining server work.** A mutation that calls
   `ctx.scheduler.runAfter` on itself needs a stop condition and a maximum
   number of rounds. A cron must return early when there is nothing to do.
4. **Query args must stay stable.** Never pass `Date.now()`, `Math.random()`,
   or a fresh id as a `useQuery` arg: each render opens a new subscription,
   and the result causes another render. Round the time on the server, or
   pass a value that only changes on a timer, such as the current day.

The safe shape for a one-time sync:

```tsx
// Client: runs once per mount while the account isn't linked.
const linkAccount = useMutation(api.users.linkAccount);
const tried = React.useRef(false);
React.useEffect(() => {
  if (tried.current || session?.status !== "member" || session.linked) return;
  tried.current = true;
  linkAccount().catch((err) => console.error("linkAccount failed:", err));
}, [session, linkAccount]);
```

```ts
// Server: values come from the token, and nothing is written when nothing changed.
export const linkAccount = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const user = await findUser(ctx, identity);
    if (!user) return null;
    const next = { clerk_user_id: identity.subject, name: identity.name ?? user.name };
    if (user.clerk_user_id === next.clerk_user_id && user.name === next.name) return null;
    await ctx.db.patch(user._id, next);
    return null;
  },
});
```

The email match in `findUser` must skip a row that is already linked to a
different Clerk id. Otherwise two accounts with the same email take turns
claiming the row.

**Audit before every promotion and every dev → main release that adds a
write:**

```bash
grep -rnE "useMutation|useAction" src           # every client write
grep -rnE "useEffect|useLayoutEffect" src       # code that runs on data/render
grep -rnE "scheduler\.run|cronJobs|runMutation" convex --exclude-dir=_generated
grep -rnE "useQuery\([^)]*(Date\.now|Math\.random)" src
```

For each mutation call site, find what triggers it. Report a table to the
user: *write | what triggers it | why it stops*. Every row's trigger must be
a user action, or a one-time write that meets all three conditions in
rule 2. A row whose answer to "why it stops" is "the data stops changing" is
a loop, so fix it before the release.
