# Sheep: working agreements

- **Don't build the game until the owner explicitly says to start.** Remove this
  line once they have.
- `docs/RULES.md` is the source of truth for scoring. Don't change a rule without
  the owner's approval. Update the rule, its worked example and its test together.
- The owner is not a programmer: explain in plain words and give click-by-click
  steps.
- This repository is public. Never commit keys, players' names, real questions
  or answers. Questions and answers live only in the database.

## Planned design
- Website on GitHub Pages; Supabase for the database and server.
- The server decides everything. Phones never receive other players' answers
  before results begin.
- Store each player's answer to each question as its own row, so simultaneous
  saves can't collide.
- Always calculate scores from the original answers plus the judging decisions,
  so undo and corrections are safe.
- Publish website and server together, to `sheep-test` first and then `sheep`.

## Fixing a mistake
1. Reproduce it with a failing test.
2. Fix it and run all tests.
3. Check it on the test copy before the real game.
