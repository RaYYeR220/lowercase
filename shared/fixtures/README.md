# shared fixtures

Cross-platform test vectors for `@lowercase/shared`. The web tests (Vitest) and the Android tests (JUnit) both run these files, so the TypeScript and Kotlin implementations stay byte-for-byte equivalent.

## Shape

Every file is a JSON array of cases:

```json
{ "name": "human-readable case name", "input": { ... }, "expected": ... }
```

Only plain JSON types are used (strings, numbers, booleans, arrays, objects, `null`). When a case expects an error, `expected` is `{ "throws": true }`. Object key order inside `input` is not significant, except in `chain.json` where the out-of-order `message` keys are deliberate.

| File | Function | `input` | `expected` |
|---|---|---|---|
| `facts.json` | `extractFacts` | `{ text, kidNames? }` | `Fact[]` (`{ kind, raw, norm }`), in text order |
| `gate.json` | `gateSuggestion` | `{ draft, suggestion, kidNames? }` | `{ ok, missing: [{ kind, norm }] }` |
| `threats.json` | `detectThreat` (default lexicon) | `{ text }` | `{ threat, matches }` |
| `tone-rules.json` | `ruleTone` | `{ text }` | `{ level, spans: [{ text, kind, start, end }] }` (`why` is UI copy, not compared) |
| `spans.json` | `locateSpans` | `{ text, spans: ToneSpan[] }` | `LocatedSpan[]` (`{ text, kind, why, start, end }`) |
| `schedule.json` | `ownerOn` / `monthGrid` (`input.fn`) | `{ fn: "ownerOn", date, custody, overrides? }` or `{ fn: "monthGrid", year, month, custody, overrides? }` | `{ owner }` or `{ owners, handoffs }` (see below) |
| `split.json` | `splitExpense` / `balance` (`input.fn`) | `{ fn: "splitExpense", amountCents, paidBy, split }` or `{ fn: "balance", expenses, split }` | `{ owedBy, owedCents }` or `{ owedBy, cents }` |
| `chain.json` | `canonicalMessage` + `chainHash` | `{ prevHash, message }` | `{ canonical, hash }` |

Offsets (`start`, `end`) are UTF-16 code-unit indexes, end exclusive (JavaScript `String` and Kotlin `String` agree).

## Rules the fixtures pin down

### Facts (`extractFacts`)

- Output is ordered by position and de-duplicated on `kind` + `norm` (first occurrence kept). Overlapping matches are resolved by priority: money, date, time, weekday, name, place.
- Curly apostrophes (`’ ‘`) are treated as `'`.
- **weekday**: full names (optionally plural) in any case; abbreviations `tue tues thu thur thurs fri` in any case; `mon wed weds sat sun` only with a capital first letter (they are also ordinary words). Norm: `mon tue wed thu fri sat sun`. `tomorrow`/`tonight` are not facts.
- **date**: `Dec 12`, `Dec. 12`, `December 12th`, `December the 12th`, optional `, 2027` year; `12 Dec`, `the 12th of December`; `12/12`, `12/12/26`, `12/12/2026` (month first). Norm `MM-DD`; the year is dropped. `the 12th` alone (no month) normalises to the two-digit day, `12`. Impossible dates (`2/30`) are ignored.
- **time**: `6pm`, `6 pm`, `6 p.m.`, `6:30pm`, `12am`; `18:00`, `5:30`; `noon`, `12 noon`, `midday`, `midnight`; `6 o'clock`. A bare number 1–12 is a time only directly after `at`, `by`, `until`, `before` or `after`, and not when followed by a unit (`minutes`, `days`, `dollars`, `kids`, …). A bare number right after `not` following a time (`6pm not 5`) is paired with it and takes its half of the day: pm when the preceding time's hour is 12 or later. Norm 24-hour `HH:MM`; a bare hour or `H:MM` without am/pm is taken as written (`at 6` → `06:00`).
- **money**: `$43.20`, `$86`, `$1,250.50`, `43 dollars`, `43 bucks`, `43 usd`, `50 cents`. Norm is whole cents as a string (`$43.20` → `"4320"`).
- **name**: each `kidNames` entry, case-insensitive, whole word (so `Ava's` matches `Ava`). `raw` is the text as written, `norm` the lowercase name.
- **place**: a run of capitalised words directly after `at` or `to` (`At`/`To` allowed), joined by single spaces, `of` or `&`; titles `Dr. St. Mt. Mr. Mrs. Ms.` may continue the run. The run stops before a weekday, month or kid name, and is skipped if it starts with one or with `I`. Norm is the lowercase phrase.

### Gate (`gateSuggestion`)

- A blank suggestion is never ok; `missing` is then every draft fact.
- Every draft fact must be satisfied by the suggestion, otherwise it is listed in `missing` (draft order):
  - weekday, date, time, money, name: the suggestion has a fact of the same kind and norm. A day-only date (`12`) is also satisfied by any full date on that day (`12-12`), but not the other way round.
  - place: the place phrase occurs in the suggestion (case-insensitive, whole words), wherever it sits.
- Facts the suggestion adds are fine.

### Threats (`detectThreat`, `DEFAULT_THREAT_LEXICON`)

- Every lexicon entry is a lowercase **regular-expression source** (plain phrases are valid sources). A space in an entry matches any run of whitespace. Entries are matched case-insensitively, between word boundaries, after curly apostrophes are folded to `'`. An entry that is not a valid pattern is matched as a literal phrase.
- `matches` are the matched substrings of the original text, in text order; overlapping matches keep the earliest, then the longest.

### Tone rules (`ruleTone`)

| kind | triggers | weight |
|---|---|---|
| absolute | `you always`, `you never`, `you're/you are always/never`, `every single time` | 2 |
| blame | `(it's/it is) (all) your fault`, `because of you`, `you ruined`, `you made me` | 2 |
| insult | `idiot stupid pathetic useless moron loser incompetent selfish lazy liar deadbeat jerk worthless clueless` (optional plural `s`) | 4 |
| sarcasm | `nice job`, `nice going`, `thanks a lot`, `thanks for nothing`, `great parenting`, `way to go`, `real mature` | 2 |
| old_grievance | `(just) like last year/time/month/summer/weekend/christmas`, `remember when you`, `you did the same thing`, `same as last year/time` | 2 |
| shouting | a run of ALL-CAPS words containing a word of 4+ letters (except `ASAP COVID ADHD IKEA NASA USPS`); a run of 2+ `!`/`?` containing `!` | 1 per span |
| threat | any `detectThreat` match | — |

Level: `threat` if any threat matched; otherwise the summed weight of the kept spans: 0 → `calm`, 1–3 → `tense`, 4+ → `hostile`. Overlaps: threat spans are kept first, then the rest by earliest-longest.

### Span location (`locateSpans`)

Model spans are matched back to the text case-insensitively (curly apostrophes and quotes folded, span text trimmed). The k-th repeat of the same span text maps to the k-th occurrence. Unmatched and blank spans are dropped; overlaps keep the earliest, then the longest; output is ordered by position and `text` is the original substring.

### Schedule (`ownerOn`, `monthGrid`)

Dates are `YYYY-MM-DD`, all math in UTC days. The anchor must be a Monday (any pattern), otherwise the call throws. With `d` = days since the anchor (negative before it) and `i = d mod 14` (always 0–13), the owner is `first` (F) or the other seat (O):

| pattern | i = 0 … 13 (Mon … Sun, Mon … Sun) |
|---|---|
| `2-2-3` | `F F O O F F F  O O F F O O O` |
| `alt-week` | `F F F F F F F  O O O O O O O` |
| `eow` | `F F F F F F F  F F F F F O O` |

So `eow` gives `first` every weekday and alternate weekends (Sat–Sun), starting with the anchor week's weekend. Overrides (accepted swaps) win over the pattern; with several overrides for one date, the last one wins.

`monthGrid` returns one row per day of the month. In the fixtures it is compacted: `owners` is the owner of each day joined into one string (`"abba…"`), and `handoffs` lists the dates whose row has `handoff: true`, meaning the owner differs from the previous day's (the 1st compares with the last day of the previous month).

### Split (`splitExpense`, `balance`)

Integer cents only (a non-integer or negative amount throws; percents must be integers 0–100 summing to 100). The non-payer owes `Math.round(amountCents * otherPct / 100)`, which for these non-negative integers equals `(amountCents * otherPct + 50) / 100` in integer division (half rounds up). `balance` rounds each `requested` expense separately, then nets them; `paid` expenses are ignored. A zero net is `{ owedBy: null, cents: 0 }`.

### Chain (`canonicalMessage`, `chainHash`)

`canonicalMessage` is `JSON.stringify` of `{ authorSeat, kind, text, refId, createdAtMillis }` in exactly that key order, with `refId` `null` when absent. String escaping follows `JSON.stringify`: only `"`, `\` and U+0000–U+001F are escaped (`\b \f \n \r \t`, otherwise `\u00xx` lowercase hex), everything else (including non-ASCII and emoji) is written as is; a lone surrogate is written as `\udxxx`. `createdAtMillis` is a safe integer written without exponent or decimals.

`chainHash(prev, canonical)` is the lowercase hex SHA-256 of the UTF-8 bytes of `prev + "\n" + canonical`. The first link uses `GENESIS_HASH` (64 zeros). The vectors in `chain.json` were computed once with Node's `crypto.createHash('sha256')` and are frozen.
