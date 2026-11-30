# lowercase

**keeps the facts, drops the volume.**

It's 11:40 pm. Maya's co-parent has just texted that Friday pickup moved to 5, that she still owes $51.60 for Leo's cleats, and that she "always" does this. Her thumb is over Send. In a custody case that reply may be read out in court a year from now: *"One parent may send fifteen hostile messages. The other parent finally snaps and sends one angry response. In court, the angry response may become the focus."* (Zachary Anderson, family-law attorney).

lowercase is a co-parenting messenger for separated parents. While you type, **Gemini Nano checks the tone on your own device** at every pause and offers a calmer version. Code makes sure every day, time, amount, place and child's name survives the rewrite, and threats are never rewritten. The draft you decide not to send never leaves your computer.

Built on the **Firebase AI Logic hybrid inference SDK**: the per-keystroke work runs on-device where it is free, private and works offline; coordination that needs a bigger model, tools or voice runs in the cloud; and on a device without an on-device model the same code falls back to the cloud. When Gemini Nano flags a message and you send it as typed anyway, the larger cloud model reads that one message before it goes: a **second opinion** that clears Nano's false alarms without ever uploading a draft you didn't send.

- **Live demo:** https://lowercase-wonm2n.web.app (no sign-up: *Try it as Maya*)
- **Android app:** [test build (APK)](https://lowercase-wonm2n.web.app/android/lowercase-0.1.0-judge.apk) · enter the code from *Take Dan's seat* to play the other parent
- **5-minute review path:** [docs/JUDGES.md](docs/JUDGES.md) · **every claim and its evidence:** [docs/CLAIMS.md](docs/CLAIMS.md)

## Who it is for

About 22.2 million US children have a parent living outside their home (US Census, P60-285). Courts in all 50 states order high-conflict parents to talk only through co-parenting apps, and those records are filed as evidence. High-conflict families are 8–12% of family cases but take about 90% of the court's attention (AFCC). Conflict between parents harms children's outcomes "whether adults are living together or not" (Harold & Sellers, 2018).

The apps that check tone today do it in the cloud and charge for it, per parent: OurFamilyWizard's top plan is $299.88 a year *for each parent*. A check on every pause while someone types is exactly the workload that is expensive in the cloud and free on the device.

## What it does

| | |
|---|---|
| **Write** | Live tone check on every typing pause, on-device. Hot phrases are underlined with a reason (blame, always/never, sarcasm, insult, old grievance, shouting). A calmer version appears in your voice: brief, informative, friendly and firm. You stay the author: send yours, use the suggestion, or edit it. |
| **Keep the facts** | A deterministic facts lock extracts every day, date, time, amount, place and child's name from your draft. A suggestion that drops or changes one is rejected, retried once with the missing facts named, and otherwise not shown. |
| **Never soften a threat** | Threats are caught by code before any model call and are never rewritten; the composer pauses instead and offers a voice cool-down call and safety resources. Incoming threats are shown in full, never summarised. |
| **Read the facts first** | Incoming hostile messages open as a facts view (asks, deadlines, amounts), computed on-device. The original is one tap away and always in the record. |
| **Coordinate** | A shared custody calendar (2-2-3, alternating weeks, every other weekend) with swap requests the other parent accepts or declines. Ask it in plain language ("can I swap my Dec 5 weekend for Dec 12?"): the cloud model uses function calling to read the schedule and propose the swap. |
| **Split costs** | Photograph a receipt; the on-device model reads amount, merchant, date and category; the other parent's share is requested at your agreed split. The photo is resized, stripped of location data and never stored. |
| **Keep an honest record** | Messages can't be edited or deleted by either parent. The server stamps each one with a sequence number and a SHA-256 hash chained to the previous one; anyone in the family can re-verify the chain on their device and export a PDF for their lawyer. Messages written with a suggestion are marked as such. |

## What runs where

Each feature has its own inference mode, set in Remote Config, with a reason:

| Feature | Mode | Why | On a device without an on-device model |
|---|---|---|---|
| Tone check while typing | `ONLY_ON_DEVICE` (behind our own availability check) | A check on every pause is only free and fast on the device; unsent drafts never leave it | Rules-only highlights while typing, one check when you press Send |
| Tone check on send | `PREFER_ON_DEVICE` | One check, on text you are sending anyway | Cloud |
| Second opinion on send | `ONLY_IN_CLOUD` | Nano flagged a message you are sending as typed; the larger model confirms or clears it | Not needed: the send check already runs in the cloud |
| Facts view for incoming messages | `PREFER_ON_DEVICE` | Instant, free, works offline | Cloud |
| Receipt photo → expense | `PREFER_ON_DEVICE` (image input) | The photo stays on the device | Cloud, resized, location removed |
| Help me reply | `PREFER_IN_CLOUD` | Multi-turn chat needs the cloud | Offline: one on-device answer |
| Calendar assistant | `ONLY_IN_CLOUD` + function calling | Tools run only in the cloud | Manual swap form |
| Cool-down voice call | Gemini Live API | Real-time voice is cloud-only | Off, with a reason |
| Demo co-parent (Dan) | `ONLY_IN_CLOUD`, lite model | Role-play on the cheapest model | Dan is away |

Every AI answer in the app carries a chip with where it actually ran (`inferenceSource`) and how long it took. *Under the hood* lists every AI call with what, if anything, left the device, and lets you force the cloud, force on-device or simulate offline.

## Measured

The same 60 synthetic drafts (40 hostile in five kinds, 8 threats, 12 neutral controls that must not be flagged) run through each arm in one browser. *Gemini Nano alone* is the on-device reading; *lowercase hybrid* adds the cloud's second opinion on the drafts Nano flagged, as if each were sent as typed. Generated from `eval/results/*.json` by `npm run eval:render`; definitions and limits in [eval/README.md](eval/README.md).

<!-- eval:start -->
| arm | hostile flagged | neutral false flags | facts intact | threats rewritten | p50 ms | p95 ms | $ per 1k checks | draft characters sent to cloud |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Gemini Nano alone | 100.0% | 16.7% | 100.0% (38 of 38) | 0 of 8 | 10419 | 24556 | $0 | 0 |
| lowercase hybrid (Nano + cloud second opinion) | 100.0% | 0.0% | 100.0% (40 of 40) | 0 of 8 | 12996 | 27303 | $0.7384 | 4,973 |
| cloud only | 100.0% | 0.0% | 100.0% (39 of 39) | 0 of 8 | 2591 | 3478 | $0.8488 | 5,684 |
| rules only | 57.5% | 25.0% | — (no suggestions) | 0 of 8 | 0 | 0 | $0 | 0 |
| send as typed | 0.0% | 0.0% | — (no suggestions) | 0 of 8 | 0 | 0 | $0 | 0 |

Run 2026-11-29 in Chrome 157.0.0.0. 60 synthetic drafts per arm: 40 hostile, 8 threats, 12 neutral controls.

Threats recognised as threats: Gemini Nano alone 8 of 8 · lowercase hybrid (Nano + cloud second opinion) 8 of 8 · cloud only 8 of 8 · rules only 4 of 8.

Answered by: Gemini Nano alone: 53 on device, 7 rules · lowercase hybrid (Nano + cloud second opinion): 10 on device, 43 on device, then cloud, 7 rules · cloud only: 53 in cloud, 7 rules · rules only: 60 rules · send as typed: 60 not checked.

Definitions: [eval/README.md](eval/README.md).
<!-- eval:end -->

## Architecture

```mermaid
flowchart LR
  subgraph Web["Web app (Chrome)"]
    W1["Composer: live tone check"] -->|ONLY_ON_DEVICE| NANO["Gemini Nano (Chrome built-in)"]
    W2["Facts view · receipts"] -->|PREFER_ON_DEVICE| NANO
    W3["Reply help · calendar · voice"] -->|PREFER_IN_CLOUD · ONLY_IN_CLOUD · Live| CLOUD
  end
  subgraph Android["Android app"]
    A1["Composer · facts view · receipts"] -->|PREFER_ON_DEVICE| NANO4["Gemini Nano 4 (AICore)"]
    A1 -.->|no on-device model| CLOUD
  end
  W2 -.->|no on-device model| CLOUD
  CLOUD["Gemini via Firebase AI Logic (App Check, limited-use tokens)"]
  Web <--> FS[("Firestore: create-only record")]
  Android <--> FS
  FS --> FN["Cloud Functions: hash chain · push · demo seat · cleanup · budget guard"]
  RC["Remote Config: models · modes · prompts · kill switch"] --> Web
  RC --> Android
```

Solid arrows run in the live demo. Dotted arrows are the fallback paths.

- **Firebase AI Logic** (`firebase` JS 13.4; `firebase-ai` + `firebase-ai-ondevice` on Android): hybrid models with a per-feature `InferenceMode`, on-device structured output (JSON schema on the web, `@Generable` on Android), `inferenceSource` on every answer, function calling, the Gemini Live API. Cloud calls use the Gemini API in Vertex AI (`global`), ask for a `LOW` thinking level (a tone check doesn't need to deliberate) and give up after 20 s, all set in Remote Config.
- **App Check**: reCAPTCHA Enterprise on the web, limited-use tokens for AI Logic and callables, enforced on AI Logic, Firestore and Functions.
- **Remote Config**: model names, every inference mode, every prompt, thinking levels, timeouts, the second opinion switch, thresholds and a `cloud_enabled` kill switch, with real-time updates. One file, [`shared/config/defaults.json`](shared/config/defaults.json), seeds the web app, the Android app and the Remote Config template.
- **Firestore**: security rules make messages create-only and seat-scoped; 76 rule tests run against the emulator.
- **Cloud Functions**: integrity chain, push to the other parent, demo families and the seat claim, retention cleanup, a budget guard that turns cloud features off (on-device keeps working) if spend reaches the cap and back on when a new budget period starts, and per-account limits on demo families, families and invite-code guesses.
- **Auth**: Google sign-in for real families, anonymous sessions for the demo.

The deterministic parts (facts lock, threat stop, rules-only tone, custody schedule, expense split, record chain) live once in [`shared/`](shared/) with JSON fixtures; the Android port runs the same fixtures.

## Tests

| Package | Tests |
|---|---|
| `shared` (facts lock, threats, schedule, split, chain) | 206 |
| `firebase/rules-tests` (security rules, emulator) | 76 |
| `functions` (unit + emulator) | 308 |
| `web` (AI routing, gates, features, second opinion, record, eval runner) | 89 + 1 end-to-end |
| `eval` (dataset labels, renderer) | 74 |
| `android` (Kotlin port on the shared fixtures, AI layer, data, screen logic) | 315 |

## Run it locally

```bash
npm install
npm run build -w functions
npx firebase-tools emulators:start --project demo-lowercase --only auth,firestore,functions
# in another terminal
cd web && npx vite --mode emulators
```

On-device inference needs desktop Chrome with Gemini Nano (Chrome 139 or later with `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`; for Gemini Nano 4 also enable the Gemma 4 built-in AI flag). Without it the app runs on the cloud and rules paths. Cloud features need a Firebase project with AI Logic enabled; see `web/src/firebase-config.ts`.

Android: `android/local.properties.example` lists the values to set; `./gradlew :app:assembleDebug`.

## Honest limits

- On-device answers take about 3–10 seconds on a recent laptop GPU once the model is warm (the eval median was 10 s, with two on-device calls when a calmer version is written; the first call after Chrome starts can take ~30 s and the app warms the model in the background). That is fast enough for a check on every pause, not instant.
- Gemini Nano flags about 1 in 6 friendly messages in our set. The second opinion clears those at Send by reading the message in the cloud, so that one message does leave the device; drafts you never send don't.
- The Android build was tested on an emulator, which has no on-device model, so there every check takes the cloud path. The on-device path on Android uses the same SDK and has not been verified on a phone with Gemini Nano 4.
- Tone tools can't read context or coded abuse; a calm-sounding message can still be controlling. lowercase never filters or hides incoming messages: the facts view sits on top, and the original stays one tap away and in the record.
- The eval set is synthetic, English-only and US-framed.
- The Android test build uses an App Check debug token (Play Integrity requires a Play listing); the token is revoked after judging.
- This is a preview: all data is deleted on January 31, 2027.

## Privacy and safety

See the [privacy notice](https://lowercase-wonm2n.web.app/privacy). If you feel unsafe, contact your local emergency number or the National Domestic Violence Hotline at 1-800-799-7233.

## License

Apache-2.0
