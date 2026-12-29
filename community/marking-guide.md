# The Rarity Room — marking guide

This is the whole scoring system in plain words. It matches the code in
[`src/engine/game.ts`](../src/engine/game.ts), the marker prompt the app sends to
`openai/gpt-5.4-nano`, and the deterministic daily panel.

## 1. A night

- One UTC date = one sitting of five open questions. Sitting index =
  `days since 1970-01-01 (UTC) modulo 30` on `community/question-deck.json`.
- Same UTC day, same sitting, same five questions for everyone. Midnight UTC turns the page.
- One answer per card, free text, 2–140 characters. Empty, one-letter and over-long answers are
  refused locally and cost nothing.
- 100 points per card, 500 per night.

## 2. Marking a card (the marker call)

The marker receives the question, the sitting's `markingNotes` and the player's answer, and must
reply with one JSON object:

```json
{ "valid": true, "reason": "...", "remark": "..." }
```

- `valid` is `true` (correct), `"partial"` (half right) or `false` (not valid). String forms
  `"true"`, `"false"` and `"partial"` are accepted too.
- `reason` is one short, kind sentence to the player explaining the mark. Required.
- `remark` is Madame Odile's one-line remark about the answer itself (never about rarity or
  points). Optional; a fixed fallback line is used when missing.
- Anything that does not fit this shape is rejected and the call is tried **once** more. If the
  second reply is also unusable, the card stops with a message and the answer stays in the box.
  There are no other hidden retries.

The exact system prompt (also in `MARKER_SYSTEM_PROMPT`):

> You are the marker for The Rarity Room, a nightly trivia parlour. You receive one open question,
> the marking notes and a player answer. Decide whether the answer is VALID (true), PARTLY right
> ("partial") or NOT valid (false) against the marking notes. Be generous to correct synonyms,
> spelling slips and playful phrasing; be firm on answers that miss the question or name no real
> thing. Then give "reason": one short, kind sentence to the player explaining the mark. Then give
> "remark": one playful one-line remark from Madame Odile, the host, about the answer itself
> (never about rarity or points). Reply with a JSON object only:
> `{"valid": true | false | "partial", "reason": "...", "remark": "..."}`.

An answer marked `false` scores 0, ends the card and **never polls the panel**.

## 3. The crowd panel (no model call — only for valid answers)

The panel is 24 ordinary people answering the same question on a quick guess. It is deterministic
per UTC day and question: the seed is a hash of `<dateKey>|<questionId>|<prompt>`, so every
browser gets the same 24 answers and counts, and the same reply scores the same for every player.
Reloading, leaving and coming back gives the same panel again; no panel call is made and no panel
is stored.

The ordinary answers come from the question's optional `panelExamples` list, or from the example
list in parentheses in its `markingNotes` (e.g. `(watch, handkerchief, coin, key, pipe)`). A seeded
random draw gives the earlier, more obvious examples most of the 24 seats and shuffles the order of
the panellists. Two deck questions whose notes name only one answer (`s09q2`, `s23q1`) have a
small fallback list in `game.ts`. If a question has no list at all, a small neutral pool is used,
so add an example list to every new question.

Older builds could ask a model for the panel; that shape still parses (`{ "answers": [...] }`) but
the app no longer uses a model for it.

## 4. Matching one panellist to your answer

Both answers are normalized first:

1. Unicode decomposed and diacritics stripped (`café` → `cafe`).
2. Lowercased; apostrophes removed; other punctuation and hyphens become spaces; runs of spaces
   collapsed.
3. Leading articles removed repeatedly (`a`, `an`, `the`).

Then each of the 24 panellists gets a weight:

| Weight | Rule | Example |
| --- | --- | --- |
| `1` | Same answer after normalization | `A hammer` vs `hammer!` |
| `0.5` | One answer contains the other as a whole-word phrase (3+ characters) | `watch` vs `a pocket watch` |
| `0.5` | They share at least one content word (3+ letters, not a stop word) | `porridge with honey` vs `porridge` |
| `0` | Otherwise | `carrot` vs `onion` |

Stop words that never count as a shared meaning: `a, an, the, of, in, on, at, to, for, with, and,
or, that, this, it, is, are, be, as, by, from, your, you, my, some, something, one, very, really,
just, like, about`.

## 5. Points and tiers

```text
share  = (full matches + 0.5 × partial matches) / 24        (capped at 1)
points = round(100 × (1 − share))                            (minimum 10 for any valid answer)
invalid answer = 0 points
```

| Tier | Weighted share of the panel | Meaning |
| --- | --- | --- |
| **Rarest** ◆ | ≤ 0.125 (at most 3 full matches) | Nobody, or almost nobody, thought of it. Takes the sash. |
| **Rare** ◇ | ≤ 0.3 | Only a few around the table thought of it. |
| **Uncommon** ○ | ≤ 0.55 | A fair answer, though not unheard of. |
| **Ordinary** □ | > 0.55 | Half the room or more said the same. |
| **Not valid** × | — | 0 points; the panel was not polled. |

A `"partial"` mark counts as a valid answer and earns points like any other.

### Worked example — the hand-written specimen

| Card | Specimen answer | Panel | Matches | Share | Points | Tier |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | a pressed violet from a dance card | watch ×7, handkerchief ×5, coin ×4, key ×3, knife ×3, pipe ×2 | 0 | 0 | 100 | Rarest |
| 2 | Rose | brown ×5, green ×4, white ×4, rose ×4, black ×3, gray ×2, gold ×2 | 4 full | 4/24 | 83 | Rare |
| 3 | porridge with honey | porridge ×16, soup ×5, cereal ×2, stew ×1 | 16 half | 8/24 | 67 | Uncommon |
| 4 | hammer | hammer ×14, saw ×4, shovel ×2, knife ×2, axe ×2 | 14 full | 14/24 | 42 | Ordinary |
| 5 | a bicycle (not a tree fruit) | not polled | — | — | 0 | Not valid |
| | | | | **Total** | **292 / 500** | 1 sash |

## 6. Share card

```text
The Rarity Room · 23 Dec 2026
◆×□◆○ 292/500
◆ rarest · ◇ rare · ○ uncommon · □ ordinary · × not valid
```

Geometric glyphs are used on purpose so the card renders in every font and terminal.

## 7. Adding a sitting to the deck

`community/question-deck.json` has 30 sittings of five questions. To add one:

```json
{
  "id": "sitting-31",
  "title": "The Greenhouse",
  "theme": "Glass, steam and cuttings",
  "questions": [
    { "id": "s31q1", "prompt": "Name something you would find in a Victorian greenhouse.", "markingNotes": "Any plausible greenhouse item (pot, watering can, glass pane, staging, seedling). No invented things.", "panelExamples": ["pot", "watering can", "seedling", "glass pane", "staging"] }
  ]
}
```

Rules the app and tests rely on:

- At least 30 sittings, **exactly five** questions each.
- Sitting ids and question ids are unique.
- `prompt` and `markingNotes` are non-empty; marking notes should say what counts, what does not,
  and when an answer is partial.
- Questions must be open (many valid answers), quick to answer, and safe for a general audience.
- After editing, run `npm test` — the deck test checks the whole file.

## 8. Cost and billing

- Marker: `openai/gpt-5.4-nano`, max 320 output tokens, temperature 0.2, JSON object.
- Panel: no model call. Built in the browser from the UTC day and question.
- Prices checked 23 December 2026 on `GET https://gen.pollinations.ai/models`:
  **$0.15** per million prompt tokens and **$0.9375** per million completion tokens
  (`paid_only: false`, so Quest credit covers it).
- Every request carries the player's own `sk_…` key from Pollinations Pay; there is no key of the
  app's own and no server.
