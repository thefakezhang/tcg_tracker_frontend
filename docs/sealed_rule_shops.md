# Sealed shops: switching sealed auto-approval on

The **Sealed shops** section of Catalog → Image auto-accept is the operator's control for rule-based sealed auto-approval (`sealed-rule-v1`, backend #3401, migration `000728`).
It lives in `app/dashboard/SealedRuleShops.tsx`, with its pure logic in `lib/sealed-rule.ts`.
The backend design, the rule itself, the tripwires and the undo paths are in `docs/image_curation_autoaccept.md` in the backend repository, section "Sealed rule-based auto-approval".

## Why it exists

The backend shipped the rule in shadow mode with every shop off, and made switching a shop on an operator-only act.
`configure_sealed_rule_shop`, `approve_sealed_rule_canary` and the canary mode of `run_sealed_rule_autoaccept` all require an authenticated operator session and refuse the service role.
Until this section there was no screen that called them, so no shop could be switched on by anyone.

## The flow

1. **Switch on.** The operator switches a shop on with proof of its held-out labels: at least 60 labels for the shop on at least 10 sheets with none wrong, and at least 381 labels with none wrong pooled across the shops being switched on, plus a note of where the labels are.
   The database checks the numbers and refuses anything under the bar; it cannot check the labels themselves, which is why the proof names where they are.
   The option "List bids with no printed condition as standard" sets `admit_unobserved_condition`, the operator's 2026-12-19 decision for sheets that print no shrink tier.
2. **Run a 10-read test.** A canary promotes at most 10 of the shop's reads, and only reads created after the shop was switched on.
   Right after a switch-on there are none, so the test answers "nothing to test yet" until the next poll brings new sheets.
3. **Approve or roll back.** The section shows each read the test approved: the sheet cell, the product, the unit, the bid and the condition (marked when the sheet did not print it).
   Approve records the operator's yes (`approve_sealed_rule_canary`); Roll back undoes every approval the test made (`rollback_image_curation_autoaccept_run`).
   Only a completed test since the switch-on that approved at least one read, with none failed or stale and nothing rolled back, can be approved.
4. **Running.** From the next poll the scheduled step approves the shop's admitted reads, within the shop's caps (50 a run, 150 a day by default) and the global daily cap.
   A tripwire pause, a switch-off or a rollback of the approved test stops it; a paused shop is switched on again from its stored proof and needs a new test.

## Proposal links

The held-out labels live on the operator's labelling page, not in the database, so the section cannot compute the proof itself.
A link `/dashboard?view=auto-accept&sealedProof=<base64url JSON>` carries the counts: `{ label_report, shops: [{ shop, labels, sheets, failures }] }`.
`parseSealedProofParam` fails closed: a malformed entry, a repeated shop or a missing report discards the whole proposal.
`eligibleShops` keeps the shops meeting the per-shop bar and offers them only if their pool clears 381 with no failure, and each shop's proof carries that pool, because the bar's pool is the set being switched on.
The link only fills in numbers; nothing is written until the operator taps and confirms, under their own session.

## Reasons

Every action records a reason.
A typed note of at least 10 characters is used as is; a blank note records a stable reason naming the action, so a phone tap stays one tap and every event is still attributable.

## Reads

The section reads `image_curation_sealed_rule_shops`, the newest 50 sealed canary runs and their rollback events, the newest 200 canary approvals, and for a shop's latest test its attempted verdicts (at most 10) with their candidates and products.
Every read is bounded by a page size the section sets, so none can meet the PostgREST row cap.
The run list in the same view labels the sealed run modes (`sealed_rule_canary`, `sealed_rule`) instead of calling them scheduled.

## Goals

- Let the operator switch sealed shops on, test and approve them from a phone, with every gate left to the database.
- Show what a test approved before the operator says yes.

## Non-goals

- Deciding the proof. The counts come from the operator's label report; the section never derives them.
- Changing caps from the screen. A switch-on keeps a shop's existing caps or the backend's defaults.
- Calling a shop's rollback since a time (`rollback_sealed_rule_shop`); that stays an operator SQL action until it is needed here.
