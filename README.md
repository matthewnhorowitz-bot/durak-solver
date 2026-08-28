# Durak Solver

A solver for Durak that you use at a real table. Enter your hand, the trump
card and every card as it is played; it counts the pack, tracks what each
opponent can be holding, and tells you whether to cover, pass or take — with
the odds behind each choice.

Three to six players, one deck or two. One HTML file, no build step to run it,
no network. Open **index.html** and play.

- Live: https://matthewnhorowitz-bot.github.io/durak-solver/
- Tests: `test/index.html` (add `?strength` for the match-play trial)

## The rules it plays by

- 52 cards, 2 through A. Single deck, or a double deck of 104 with real
  duplicate cards.
- Seven cards each. The trump is the face-up card under the draw pile, and it
  is the last card drawn.
- Any trump beats any plain card; a trump attack needs a higher trump.
- **Throw-ins:** once a bout opens, anyone may add cards of a rank already on
  the table.
- **Passing:** the defender may play a card of the same rank to push the bout
  to the next player. Same rank only. It can be chained onward, and never past
  what the next defender can hold.
- **At most five attack cards per bout**, counted across passes, and never more
  uncovered cards than the defender is holding.
- Deck dry and your hand empty means you are out. The last player still holding
  cards is the durak.

Every one of these is a named constant in `parts/b_data.html` or a single
branch in `parts/c_rules.html`, so a house rule is a small edit.

## Keeping up in a big game

Six-handed, the table moves faster than anyone can log it, so three things are
built for that:

- **A bout's throw-ins are one step, not one per player.** Tap the card you saw
  land, whoever put it there, or tap *Nobody added anything* to close the round
  out in a single tap.
- **It advises before the action reaches you.** Where your next decision can be
  reached by assuming nobody else throws anything in, the app works it out and
  shows it under *If it comes to you*, so you can decide while the table is
  still moving. It re-checks against what actually happens. Where an opponent
  would have to attack or defend first, it says nothing rather than inventing
  their card — that covers roughly one moment in six.
- **The hand read is always on.** Under each of your cards, how many cards that
  beat it are still out; how many trumps are still against you; which ranks are
  spent and so can never be thrown at you again. No sampling, no search, and
  nothing waiting on anyone else's move.

### Who threw it in

When more than one seat could have played a card, the app asks which. It is
worth answering. Card counts decide how big a bout may get and when a seat goes
out, so a wrong one slowly pulls the running order out of step: answering
*Not sure* every time held a game together in only 2 of 12 trials, against 8 of
8 when the seats were named. When you do use it, the counts beside each seat are
editable with − and +, and correcting one moves a single unnamed card between
two seats rather than inventing anything.

## How it decides

Every card that leaves a hand in Durak leaves it face up. The only hidden
information is what is still held and what is still in the deck — so the
advisor's partial view is an ordinary engine state whose unknown cards sit in
one extra slot, and sampling a world just means spending that slot on real
cards. Watching a defender scoop the table turns unknowns into knowledge for
free, which is where most of the edge over a human comes from: nobody at the
table remembers all thirty of those cards by the fourth bout.

On top of that:

- **Sampling.** Deal the unseen cards into the unknown slots at random,
  hundreds of times, honouring every hand size and the face-up trump. Two soft
  inferences nudge the deal — a player who took probably could not cover, one
  who declined a throw-in probably had no match — but neither ever rules a
  world out. Both are weighted from measurement, not intuition: the calibration
  test re-measures them and fails if either stops beating chance.
- **Search.** Each candidate move is played out to the end in every sampled
  world, against the same worlds for every move so the comparison is paired.
  The number on screen is how often you avoid finishing last.
- **Exact endgames.** Once the deck is dry and few enough cards are left, the
  position is small enough to solve outright rather than sample, and the app
  says so. Durak with three live players is not zero-sum, so this is max^n:
  every player picks the line best for themselves.

## Building

```sh
./build.sh
```

Concatenates `parts/` into `durak-solver.html` (standalone), `artifact.html`
(a fragment for hosts that supply their own document) and `test/index.html`,
plus a copy of the standalone page as `index.html` for GitHub Pages. There is
no node here and the browser is the real target, so the tests run against the
very same script the app ships.

Load order is the filename prefix: `a_shell` (styles and the app root),
`b_data`, `c_rules`, `d_solver`, `e_ui`, `f_events`. `c_rules` and `d_solver`
are pure — no DOM — which is what lets the test page load them on their own.

## Tests

Open `test/index.html`. The suite covers card conservation after every single
transition, move generation against a deliberately naive reference, the bout
caps and pass chains, ten thousand self-play games across all eight table
sizes, and the tracker's soundness — that it never rules out what actually
happened, and that every card it claims as known is truly held.

It also covers the two pieces that let you get ahead of the table: that the
look-ahead lands on exactly the position the real declines lead to and never
touches your hand, and that the hand read's threat counts agree card for card
with the real hands and the real pile.

`test/index.html?strength` adds the trial that matters most: sixty paired
games per table size where one seat uses the solver and the rest play the
baseline policy the solver rolls out with, on identical deals. It takes a few
minutes. It is the only test that shows the thing plays well rather than
merely legally.
