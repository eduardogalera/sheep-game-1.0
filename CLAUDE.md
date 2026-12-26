# Sheep: working agreements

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

## Where things are
- `supabase/functions/_shared/engine.ts`: scoring rules, pure code.
- `supabase/functions/_shared/handler.ts`: what the server does with each request.
- `supabase/functions/_shared/results.ts`: judging, challenges and moving between
  questions, pure code. `questions.ts`: the editor's pasted lists and checks.
- `supabase/migrations/`: tables and the functions that lock rows. Never edit a
  published migration; add a new one.
- `src/roomStore.ts`: keeps answers on the phone until the server has them.
  `src/editorStore.ts` does the same for the question list.
- `src/dashboard.tsx`: the owner's dashboard, a separate page with totals only. Never add
  names, questions or answers to it.
- `npm run dev` runs everything on one computer, with a real Postgres and no accounts.
- `npm test` runs all tests. Pushing to `main` publishes to the test copy and plays
  a game there with 20 simulated phones (`scripts/smoke.mjs`).

## Releasing to the real game
Only when the owner asks, and never while people are playing (the dashboard shows who is online). `main` goes to the test
copy; the real game is built from the `live` branch.
1. `git push origin main:live`
2. `gh workflow run publish.yml --ref main -f release=true`

To go back to an older version, point `live` at that commit and run step 2. That puts
back the website and server, not the database, so migrations must keep working with the
previous version.

## Fixing a mistake
1. Reproduce it with a failing test.
2. Fix it and run all tests.
3. Check it on the test copy before the real game.
