# Claims and evidence

Every public statement about lowercase, with how strong the evidence is and how to check it.

- **REPRODUCIBLE**: a script or test in this repository produces it.
- **VERIFIED-LIVE**: observed on the deployed app or a real device; the steps to see it are given.
- **MODELED**: an estimate from stated inputs, not a measurement.
- **NOT-CLAIMED**: things we deliberately do not claim.

## Product behaviour

| Claim | Tier | Evidence |
|---|---|---|
| The live tone check runs on the device and drafts are not sent anywhere while you type. | REPRODUCIBLE + VERIFIED-LIVE | `web/src/ai/router.ts` routes the live check with `only_on_device` behind `onDeviceStatus() === 'available'` and discards any answer whose `inferenceSource` is not on-device (tests: `web/src/ai/router.test.ts` "ONLY_ON_DEVICE is never invoked…", "…came from the cloud is discarded"). Live: *Under the hood → AI receipts* shows `on this device` and "nothing left this device". |
| A message Gemini Nano flagged and the parent sends as typed is read once by the cloud model before it goes; drafts that are not sent are never uploaded. | REPRODUCIBLE + VERIFIED-LIVE | `web/src/app/secondOpinion.ts` + `secondOpinion.test.ts` (17 cases), `useComposer.ts` (the only caller is Send); Android `ComposerLogic.needsSecondOpinion` / `confirmFinished` + tests; route `mode_tone_confirm` = `only_in_cloud` in Remote Config; the hybrid eval row scores the final reading and keeps Nano's alone. |
| Without an on-device model the same features work through the cloud or rules. | REPRODUCIBLE + VERIFIED-LIVE | `resolveRoute` table tests in `web/src/ai/router.test.ts`; open the demo in a browser without Nano. |
| A suggestion that drops a fact is never shown. | REPRODUCIBLE | `shared/src/gate.ts`, fixtures `shared/fixtures/gate.json`; `web/src/ai/features/features.test.ts` "suggestion missing $43.20 is retried once, then dropped". |
| Threats are never rewritten. | REPRODUCIBLE | Threat short-circuit before any model call in `web/src/ai/features/tone.ts`; a model-detected threat also clears the suggestion (tests in `features.test.ts`); eval column "threats rewritten". |
| Incoming threats are never summarised or hidden. | REPRODUCIBLE | `readFactsView` sets `threat: true` when the rules find one even if the model missed it (test "rules threat wins…"); `Thread.tsx` renders threats in full. |
| Messages cannot be edited or deleted by either parent. | REPRODUCIBLE | `firebase/firestore.rules` (create-only messages); `firebase/rules-tests/rules.test.ts` "any update/delete of a message → denied". |
| The record is hash-chained and verifiable on the device. | REPRODUCIBLE | `functions/src/chain.ts` (server stamp), `shared/src/chain.ts`, `web/src/app/record.ts` `verifyChain` with tests for edited, removed and pending messages. |
| Receipt photos are resized and stripped of location data before any model sees them, and never stored. | REPRODUCIBLE | `web/src/ai/features/receipt.ts` `prepareImage` re-encodes through a canvas (no EXIF); there is no Storage write anywhere in the code. |
| Cloud features degrade instead of the demo going down if spend reaches the budget. | REPRODUCIBLE | `functions/src/budget.ts` + `functions/test/unit/budget.test.ts`; kill switch tests in `web/src/ai/router.test.ts`. |

## Numbers

| Claim | Tier | Evidence |
|---|---|---|
| Eval results (hostile flagged, neutral false flags, facts intact, threats rewritten, latency, cost, characters sent to cloud). | REPRODUCIBLE | `eval/results/*.json`, rendered by `npm run eval:render`; rerun at `/eval`. Browser and date are recorded in each file. |
| On-device answers take about 3–7 s once warm; the first call after Chrome starts can take ~30 s. | VERIFIED-LIVE | Measured in Chrome 157 on a laptop with an RTX 4060; per-item latencies in `eval/results/lowercase-hybrid.json`. Varies by hardware. |
| 22.2M US children have a parent living outside their home. | Cited | US Census Bureau, P60-285 (2025). |
| High-conflict families are 8–12% of cases and take ~90% of court attention. | Cited | AFCC, *Innovations in Interventions with High Conflict Families* (2008). |
| OurFamilyWizard's top plan costs $299.88 a year per parent. | Cited | ourfamilywizard.com/pricing, checked November 2026. |

## NOT-CLAIMED

- That lowercase improves custody outcomes or reduces conflict. We have not measured either.
- That tone checks detect coercive control or coded abuse. They can't.
- That the Android on-device path has been run on a phone with Gemini Nano 4. It has been run on an emulator (cloud path) only.
- That any message is legally admissible. Courts decide that; the export shows exactly what was sent and when, and whether a suggestion was used.
- That model outputs are correct. Suggestions are suggestions; the parent is always the author.
