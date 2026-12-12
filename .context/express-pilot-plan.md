# StadiYums Express Pilot Plan

Working draft. Owners, event date, and thresholds to confirm.

## Goal and scope

Prove that fans will order a small snack-and-drink menu on mobile web and that venue staff can deliver to the right seats during a rush. Start with one game, one section, and one stand. No app download. Keep prepared meals, alcohol, POS integration, native apps, loyalty, and multi-venue rollout out of the first pilot unless the venue requires a scope decision. No venue or event commitment is assumed.

## What exists in code

- This monorepo contains Fan, Runner, Vendor, and System Admin on Next.js and PostgreSQL/Drizzle. Fan tracking and the Runner queue poll for updates. This is a source review, not a deployed workflow test.
- Fan uses a fixed demo menu. Place order accepts aisle, seat, and item quantities; the demo skips payment. Confirm venue section/row/seat mapping, the approved menu and how paid orders/refunds will work before accepting public orders.
- This monorepo owns product implementation. The static demo is for venue conversations; the marketing repo owns the venue-facing pitch and demo request.

## M0: Agree on a narrow pilot

- [ ] Partnerships and venue operations: Confirm one stand, one zone, candidate game, menu, runner coverage, and support owner.
- [ ] Partnerships and venue finance: Confirm seller, pricing, settlement, and refund owner. If payment is not approved, do a staff-only, no-charge rehearsal.
- [ ] Product and venue operations: Agree on staffing during rushes, scorecard thresholds, and when to pause new orders.

**Exit:** Written scope, named venue lead and backup, and agreed go/no-go criteria.

## M1: Rehearse the existing order loop in staging

- [ ] Engineering: Deploy the needed Fan, Runner, and ops surfaces with an isolated database. Run migrations, seed fixtures, and run build, typecheck, domain tests, and browser smoke checks.
- [ ] Engineering and operations: Use the approved pilot catalog and validate section, row, and seat within the zone. Add sold-out controls, an order cap, and an intake pause.
- [ ] Engineering: Verify staff-only ops, customer-scoped order tracking, one runner per order, and timestamps for the scorecard.

**Exit:** A rehearsal order can be placed, claimed, updated, and marked delivered across Fan and Runner.

## M2: Clear payments and game-day exceptions

- [ ] Engineering and venue finance: Verify checkout, paid-only fulfillment, safe retries, voids, and refunds in test mode. Reconcile orders with payment records.
- [ ] Operations and QA: Rehearse on venue Wi-Fi and cellular. Check rush volume, wrong seat, item outages, missed handoffs, payment failure and fallback instructions.
- [ ] Partnerships: Verify the venue demo and pitch match the actual pilot. Get event approval before distributing any fan-facing links or signs.

**Exit:** Rehearsal passes, refund and support owners are on call, and venue operations approves the pilot.

## M3: Run one game and review

- [ ] Venue operations and product: Run the limited pilot, pause if capacity or payment reconciliation breaks, and log misses and reasons.
- [ ] Product and venue lead: Review by the next business day. Repeat, shrink and fix, or stop. Expand only if staff can maintain the agreed service level.

**Scorecard:** Paid orders per game, average order value, median and 90th-percentile paid-to-delivered time, delivery accuracy, cancellations/refunds, runner capacity, and fan feedback. Draft targets to agree, not promises: median at most 10 minutes, 90th percentile at most 15 minutes, at least 95% correct deliveries, and no unmatched charges.

## What earns the next phase

- **Rewards:** Verify enough repeat orders across games to justify accounts, loyalty, and a native app.
- **SeatSide:** Add prepared meals and preorders after the stand can keep delivery on target during rushes.
- **Fan Experience:** Test one exclusive menu item or fan promotion once a venue partner wants it and operations can support it.

Use M0–M3 to group tasks. Give each task one owner, dependency, acceptance check, and status. Link existing work before creating duplicate tickets. Keep future phases out of the active sprint.

## Repo references

- [Product baseline](https://github.com/StadiYums/stadiyums-monorepo/tree/b10a36e1d9e46113e06a861de8f3e54199a111e3)
- [Static demo](https://github.com/StadiYums/stadiyums)
- [Venue-facing marketing](https://github.com/StadiYums/stadiyums-marketing)
