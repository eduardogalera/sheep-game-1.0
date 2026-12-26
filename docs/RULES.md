# Sheep: approved rules

This file is the source of truth for scoring. Every worked example below must
have a matching automatic test.

## Rounds and Power-Ups
- The game master sets each round's multiplier. Starting template: 1x, 2x, 3x,
  4x, 5x, then a 10x bonus question.
- Each player has five Power-Ups, at most one per question.
- No Power-Ups in the opening round or on the bonus question.
- A Power-Up adds 1 to the multiplier, for gains and losses.
- A Power-Up used on a blank or forbidden answer is still spent.

In the tables below, `m` is the round multiplier, plus 1 if that player used a
Power-Up.

## Sheep

| Answer | Points |
|---|---|
| Matches others | people in the group × m |
| Unique, blank or forbidden | 0 |

There are no wrong answers in Sheep, only forbidden ones named in the question.

## Reverse Sheep (RS)

| Answer | Points |
|---|---|
| Correct and unique | bonus × m |
| Correct, but matches others | −(people in the group) × m |
| Wrong, blank or forbidden | −(L + 2) × m |

- `L` is the size of the largest group of matching correct answers, or 0 if no
  correct answers match.
- People who give the same wrong answer each get the wrong-answer penalty. They
  never count towards `L`.
- The bonus depends on how many unique correct answers there are:

| Unique correct answers | Bonus each |
|---|---|
| 1 | 15 |
| 2 | 10 |
| 3 | 6 |
| 4 | 3 |
| 5 or more | 1 |

## Matching answers
- Capitals, accents and punctuation are ignored.
- The game master merges or splits the rest. Everyone sees the groups before
  the question is scored.
- Blank answers never match each other.

## Challenges
- Anyone can challenge a grouping or a right/wrong decision before that question
  is finalised.
- A majority of votes cast wins. A tie keeps the original decision.
- The game master can close a vote if someone doesn't respond.

## Playing and winning
- Up to 20 players. The game master plays too, and can't see answers until
  everyone has finished.
- Players can change answers and Power-Ups until they press "Submit all".
- Nobody can join once results begin.
- If someone never finishes, the game master either counts their missing answers
  as blank or removes them.
- The highest total wins. A tie is a shared win.

## Worked examples

**A. Sheep, 1x, six players**

| Answer | Players | Points each |
|---|---|---|
| McDonald's | 3 | 3 |
| Burger King | 2 | 2 |
| KFC | 1 | 0 |

**B. Sheep, 2x, five matching players:** 10 each, or 15 with a Power-Up.

**C. RS, 2x, five matching players:** −10 each, or −15 with a Power-Up. A wrong
answer to the same question gets −14.

**D. RS, 3x, eight players**

| Answer | Players | Normal | With Power-Up |
|---|---|---|---|
| Big Mac | 4 | −12 | −16 |
| Fries | 2 | −6 | −8 |
| Oreo McFlurry (unique) | 1 | +45 | +60 |
| Whopper (wrong) | 1 | −18 | −24 |

**E. RS, 3x, no correct answers match:** a wrong answer gets −6.
