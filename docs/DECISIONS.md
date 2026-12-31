# Decisions, and why

The questions someone reading this code would ask. Where the first answer didn't hold up, the code was changed, and that's noted.

## Speed

**How do you know it's fast?** `npm run speed` opens the store version in a real Chromium, slows the page four times, and times 22 responses from the click to the first frame that shows the result. It does each five times and fails if the slowest passes 500 ms. CI runs it on every pull request. On an M4 MacBook, over three runs, the slowest was 288 ms (one "Back to task") and most took under 70 ms.

**What was actually slow?** One queue protects the session's state, and slow work was done while holding it: reading a page, waiting up to 8 seconds for the companion, drawing a card on a page that wasn't answering. Any press waited behind that. *Changed:* slow work happens outside the queue and comes back in with its result, which is dropped if things have moved on. `waiting.test.mjs` fails on the old code. Reviewing this found the same mistake in the new code, asking Chrome whether its model is there, and that was moved out too.

**The panel asks for its state every second. Why?** The clock needs it. But it was also how a press showed up, so a result could be a second late. *Changed:* the panel now redraws when the state changes, and the poll only moves the clock. An older reply can no longer draw over a newer one.

**The AI takes over a second. How is that under 500 ms?** It isn't, and it doesn't claim to be. What's under 500 ms is OnTask's response to you: the page shows "Checking", a press shows it's working, and nothing waits for the answer. In real Chrome 159, a page took about 2 to 4.5 seconds in all, and the first one after a cold start about 20.

## Judging pages

**Why match words before using a model?** It's instant and free, and right when the task's own words are in the title. The model is asked only when that doesn't settle it.

**Why is one matching word enough?** On most sites a coincidence costs nothing. On YouTube it does: an essay on World War I made a World Cup video count as work. *Changed:* on known distraction sites the model checks matches too, and if the two disagree the page is "not sure".

**Can the model call my work off task?** Not by itself. On pages it hadn't been tuned on, it called a calculator and a bank's loan page off task. *Changed:* a page is off task only when the model says so and it's on a site known for distraction. After that, neither set had any work called off task.

**How good is it?** On made-up pages, by `extension/test/model/run.mjs`:

| | Titles | Chrome's model |
|---|---|---|
| Judging, pages it was tuned on | 11 of 26 | 22 of 26 |
| Judging, pages it hadn't seen | 5 of 14 | 7 of 14 |
| Naming the task, tuned | 8 of 11 | 11 of 11 |
| Naming the task, unseen | 4 of 7 | 7 of 7 |

The unseen misses are all "not sure", which waits twice as long and then asks. The off-task rule was tightened after seeing the unseen pages, so that column isn't fully independent any more. These are small sets written by the developer, not measurements of real use.

**Why run it on the computer and not call an API?** The input is whatever page you're on, which can be anything. Keeping it local means there's no server to trust, pay for or secure. The cost is that weaker computers don't get it.

## Running in Chrome

**Why is all the state in `chrome.storage.session`?** Chrome stops the background after about 30 seconds of quiet. Anything held in memory is lost, so memory only holds things that can be made again, like a loaded model. A page that was being read when that happened is read again within a minute.

**Why alarms and timeouts?** Alarms survive the background stopping but don't fire sooner than 30 seconds. Shorter waits get a timeout as well, and every handler checks it's really due.

**Why access to all sites?** Work can be on any site. OnTask reads only the page in front of you.

**Why isn't the store version a separate copy?** Two copies would need every fix twice. `scripts/pack-extension.mjs` makes it from the same code by leaving out the phone's files and turning off one switch. A test checks nothing of it is left.

**What if a prompt can't be shown?** *Changed:* when Chrome refused to open the small prompt window because it would land off the screen, the error undid whatever caused it, so a break never started. A prompt that fails no longer takes the action with it.

**Why two minutes before speaking up?** It's a starting point, and it hasn't been tested on real users. It's a setting.

## AI techniques considered

| Technique | Here |
|---|---|
| Reasoning before answering | **Used.** Saying what the page is about first scored 23 of 24, against 22 for the verdict alone. A second line of reasoning took 30% longer and scored the same. |
| Spending more computing only where it pays | **Used.** Words first, the model only when they don't settle it. |
| Several answers and a checker | **Tried, then simplified.** Asking the model twice still called work off task. Checking it against the list of distraction sites didn't, and it's one question instead of two. Guesses are checked against the words on the page. |
| Learning from examples in the prompt | **Tried, left out.** Showing it past corrections fixed 1 more page of 13, too little to justify keeping them. |
| PPO, GRPO, process reward models | **Not used.** They train a model. OnTask uses ones it can't train, and has no data to train on. |
| Monte Carlo tree search | **Not used.** It searches long chains of steps. This is one short decision. |
| Self-improvement, situational awareness | **Not used.** These describe research on advanced models, not features. |
