# Assigninantor 3000

Daily patient assignment for a rotating team — keeps interns and attendings with the
patients they already know, and lets a human overrule any of it before the list is final.

**No protected health information.** A patient is a room number plus an optional short
operational tag (`obs`, `tele`, `iso`). There is no field for a name, MRN, date of birth,
diagnosis, or free text anywhere in the system. That absence is the mechanism, not a
policy note — please don't add one.

---

## Where this is up to

| | |
|---|---|
| ✅ **Assignment engine** | Built and tested headlessly. `npm test`, `npm run demo` |
| ✅ **Visual mockup** | Interactive, real solver output, no backend. `npm run mockup` |
| ⏳ **The app** | Next.js + Postgres on Vercel — not started, gated on sign-off of the mockup |

The mockup comes first on purpose. It is cheap to throw away, and agreeing on how the
board looks and feels is worth more than an early database schema.

## Try it

```bash
npm install
npm test        # 41 unit tests over the solver
npm run demo    # solve a sample day and print it as a table
npm run mockup  # build mockup/board.html, then open it in a browser
```

## How the assignment works

**Continuity** between a person and a patient is a recency-weighted count of the days
they have already spent together:

```
score = Σ over prior shared days:  0.5 ^ (daysAgo / 7)
      + a flat bonus if the pairing held yesterday
```

The half-life means relationships fade on their own as people rotate off — nobody has to
prune stale history. The separate yesterday bonus exists because decay alone treats
"yesterday" and "two days ago" as nearly the same, and clinically they are not: the
overnight handoff is the one most worth avoiding.

**Assignment** runs in four stages, each an optimal min-cost matching:

1. patients → teams — established patients stay put, new ones fill gaps
2. attendings → teams — continuity with the census, plus weekly stickiness
3. interns → teams — how *many* a team gets follows workload, *which* ones follows continuity
4. patients → interns, within a team only

Team boundaries are structural: an intern can never be handed a patient from another
team, at any stage.

**The cap is soft.** Each intern's capacity is tiered arcs whose surcharge rises with
every patient past target, so going over is possible but priced. Because the surcharges
never decrease, the cost curve stays convex — the condition under which min-cost flow
returns a true optimum rather than an approximation. The cap is exceeded only when the
continuity it buys is worth more than the penalty, and every instance is flagged.

**Three proposals** are offered each morning — continuity-first, balanced, even-split.
They differ in exactly one thing: how expensive it is to exceed the cap. Everything else
is held identical, because if they scored continuity differently there would be no honest
way to compare their continuity numbers, and the comparison is the whole point.

### Two decisions worth knowing about

*Staffing follows workload, not history.* An earlier version let continuity decide both
how many interns a team got and which ones, and produced mornings where one intern
carried fourteen patients because nobody else had history with that team. Slots a team
needs to stay at the day's average are now weighted by the load they relieve.

*Reported load is measured against the day's fair share*, not the team's internal share.
When a team is short-staffed those two numbers diverge, and the gap is the honest signal
that the problem is staffing rather than the assignment.

## Layout

```
src/solver/      the engine — pure, no DB or UI imports
  continuity.ts    recency-weighted scoring
  mincostflow.ts   min-cost max-flow + the soft-capacity builder
  assign.ts        the four stages
  proposals.ts     the three presets
src/sample/      deterministic sample world, seeded so runs are reproducible
tools/           mockup builder and its HTML template
tests/           41 unit tests
```

## Still open

Team names, your typical census and intern count, and whether attendings need a cap of
their own. Sensible defaults are seeded and all of it is meant to be editable in the app.
