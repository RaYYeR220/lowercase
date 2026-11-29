# Review lowercase in 5 minutes

Everything below works from a public URL with no sign-up. Desktop Chrome with Gemini Nano shows the on-device path; any other browser shows the cloud and rules paths, which is the hybrid fallback the app is built around.

## 1. Open the demo (30 s)

https://lowercase-wonm2n.web.app → **Try it as Maya**.

You are Maya, co-parenting Ava (9) and Leo (6) with Dan on a 2-2-3 schedule. The server seeds two weeks of real-looking history. Dan is played by the cloud model; he is curt and blaming but never threatening.

Look at the header chip: **Gemini Nano on this device** (on-device path) or **no on-device model: checks run in the cloud on send** (fallback path).

## 2. Read Dan's last message (30 s)

It opens as **Facts first**: what he asks, by when, how much. The chip on it says where it was computed (`on this device · 6 s` on a Nano machine). **Show original** reveals his exact words. Nothing is hidden from the record.

## 3. Write an angry reply (1 min)

Paste:

> Typical. You ALWAYS change things last minute. Fine, I'll pick up Leo Fri at 5pm, but you owe me $51.60 back for the cleats.

- Rules underline the heat immediately. The facts (Leo, Fri, 5pm, $51.60) get lock chips.
- After you stop typing, the on-device model returns its reading and a **Calmer version**, e.g. *"Picking up Leo Fri at 5pm. Please reimburse $51.60 for the cleats."*, with "4 of 4 facts kept".
- Without Nano: press **Send** instead. The message is held for one cloud check (about 3 s, never more than 8 s) and the same card appears.

Choose **Use it** or **Keep mine** and send. Dan answers in a few seconds. Your message shows `suggested wording` and a lock `#17`: its place in the hash chain.

**Second opinion (Nano machines).** Type a friendly message with a trigger word, e.g. *I'll never be late again, promise. See you Wednesday at 6pm.* Gemini Nano may flag "never". Press **Send** without taking its suggestion: the status reads *Gemini Nano flagged this · second opinion · cloud*, the cloud model reads that one message, clears it, and it is sent as typed with the tag `checked · on device → cloud`. Send an angry one as typed instead and the cloud agrees: its own calmer version appears once, labelled *Second opinion*.

## 4. Try a threat (30 s)

> Pick Leo up Fri 6pm or you'll regret it.

No suggestion appears, ever. The composer pauses with **Talk it through first** (a voice call over the Gemini Live API) and **If you feel unsafe**.

## 5. Open Under the hood (1 min)

- **AI receipts**: every model call with where it ran, the latency, the model, and what left the device ("nothing left this device" for on-device calls).
- **Route**: switch to *Cloud only*, *On-device only* or *Simulate offline*, then type again and watch the chips change. *On-device only* without Nano says so instead of quietly using the cloud.
- **What runs where**: the inference mode for each feature, read live from Remote Config.

## 6. Calendar, expenses, record (1 min)

- **Calendar** → *Ask the calendar*: "Can I swap Dec 5 for Dec 12?". The cloud model calls `getSchedule` / `proposeSwap` and creates a request; Dan accepts.
- **Expenses** → add a receipt photo; it is read on the device when it can be.
- **Record** → **Verify this record** recomputes every SHA-256 hash on your device; **Export PDF** produces the lawyer copy.

## 7. Two devices, one thread (optional)

In the header, **Take Dan's seat** shows a QR code and a six-letter code. Open it in a second browser, or enter the code in the Android test build, and you play Dan yourself; the bot goes quiet. Each side's chips show its own path: Maya's Chrome on-device, Dan's Android in the cloud.

**Android test build:** [lowercase-0.1.0-judge.apk](https://lowercase-wonm2n.web.app/android/lowercase-0.1.0-judge.apk) (debuggable, Android 8.0+). It uses a temporary App Check debug token that is revoked after judging. Open it, enter the six-letter code from **Take Dan's seat**, and you are Dan.

## Evidence

- Eval tables: [README → Measured](../README.md#measured), raw results in [`eval/results/`](../eval/results/), method in [`eval/README.md`](../eval/README.md). Run it yourself at https://lowercase-wonm2n.web.app/eval (results download as JSON; nothing is stored).
- Every claim and how to reproduce it: [CLAIMS.md](CLAIMS.md).
- Security rules and their 75 tests: [`firebase/firestore.rules`](../firebase/firestore.rules), [`firebase/rules-tests/`](../firebase/rules-tests/).
- Where Firebase AI Logic is called: [`web/src/ai/router.ts`](../web/src/ai/router.ts) (`getGenerativeModel` with `InferenceMode`), [`web/src/ai/features/`](../web/src/ai/features/), [`android/app/src/main/java/app/lowercase/ai/`](../android/app/src/main/java/app/lowercase/ai/).
