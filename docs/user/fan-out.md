# Fan out a job to several agents

Put `$fan-out` in a message to split one job between several agents. The agent you send it to leads: it splits the job into units, 456code runs each one with the models you picked, and the lead checks the results and reports back.

`/fan-out` works too. Sent without a job, it fans out the work you have been discussing. You can also just ask for parallel agents in your own words, which uses the same lineup a new `$fan-out` starts with.

## Pick a lineup

With `$fan-out` in your draft, a **Fan-out** chip shows what will run. Send it as is, or open the chip to change it:

- **Aggression**: How much ground to cover inside the job.
- **Workers**: The models that do the work. Check more than one to share the units between them. Unchecked models are backups.
- **Cross-check**: A fresh agent checks finished work. You can turn it off.
- **Final review**: One review of the whole result, once fixes are in. It is off unless you turn it on.
- **Review split before launch**: Always wait for your OK before any agent starts.

Cross-checks and final reviews each use the first available model in their own list, even if it also did the work. The card shows when a fresh agent uses the same model.

Every fan-out starts from the lineup in **Settings → Models & agents → Fan-out** (on mobile, under **Settings → Models & agents → New threads**), with the models you last sent. **Recent** brings back an earlier set of models. Recent sets are kept per environment, so they are the same in every thread and on every device connected to it. Changing the models in Settings makes those the next ones again.

## Share the work between models

With more than one worker checked, choose how the units are split:

- **Even**: Each checked model gets about the same number of units.
- **Mostly** one model: It gets twice as many units as each of the others.

456code hands out the units. To put a model on a certain part, say so in your message, such as "Opus on the UI". The agent stops and asks if you want work done by a model that isn't checked. When a checked model runs out of usage, the other checked models take over its units before the backups do.

## Get another take on a unit

A lane has another model do its own take on one unit. It only reads and reports, and the takes stay separate in the final report. To ask several models one question and get a single recommendation, use `/consult`.

Choose **+ Lane** on a unit's row while it is waiting or running, or ask for one in your message. The model must be in the run's **Workers** list and not already on that unit.

## Aggression levels

| Level          | What it covers                                                     | How cross-checks run                             |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------ |
| **Light**      | The main parts, in a few big units                                 | Only units where a mistake would be costly       |
| **Normal**     | Every part of the job, in one pass                                 | In groups of up to five, as work finishes        |
| **Aggressive** | Edge cases and nearby code too, in small units, with a second pass | Each unit on its own                             |
| **Max**        | Every angle, with more passes until one finds nothing new          | Each unit on its own, plus how they fit together |

On **Aggressive** and **Max**, the agent adds the next piece of the job as units finish. On **Light** and **Normal**, it adds units only when you ask.

A higher level uses more agents and more usage. It never widens the job: problems outside it are reported, not fixed.

## Plan first, then fan out

While [Plan mode](./composer.md) is on, a fan-out only researches: its agents read and report instead of editing.

When the plan is ready, the button that implements it has two halves. The arrow implements the plan with the thread's own agent. The split icon sets up a fan-out instead: it puts `$fan-out` in your draft and opens the lineup, starting from your aggression level in Settings and the models you last sent. On mobile, the button is on the plan itself.

Change what you want, then send. Sending approves the plan, how it is split and the models, so agents start right away. Send `$fan-out` on its own: with more text, it is a new request. To go back, clear the draft.

If you want a say in the split, ask for a plan that will be built with a fan-out, and the plan lists its units.

If Plan is turned back on during a build, running units finish and the rest pause. **Start** on the card turns Plan off and goes on.

## Follow the run

A card under your message lists every unit with its model and status. Open a unit to see its thread. Large runs start in batches, and until a unit starts you can change its model or split the waiting units between your workers again. **Stop all** asks first, then cancels the unfinished units and keeps finished work. A stopped run can't be restarted.

Units use the lead thread's [permission mode](./permission-modes.md). The card marks a unit that needs an approval or has a question. Open the unit to answer.

## When a model can't finish

- **Out of usage**: Another checked worker takes over, then your backups in order. Reviews move to the next model in their own list. If none is left, the unit stops and shows **Out of usage**. Choose **Send to next model** once one has usage again.
- **Refused or failed**: The unit stops and the others keep going. Choose **Send to next model** on the card to hand it on, as long as your order has another model that hasn't refused or failed it.
- **Unchecked**: None of the models for that check or final review was available.

## When it waits for your OK

Choose **Start** above the composer to approve work in any of these cases.

- **Review split before launch** is on.
- The job could reasonably be split another way.
- The run would act on an audit you haven't approved.
- The run would open a branch or pull request per unit.
- New units take the run past twice its approved size. Approving a batch resets that limit to twice the new total. Units that declined the work don't count.

The approval card lists only the work waiting for your OK. Choose **View full run** to inspect the whole split without scrolling back. **Start** approves all work currently waiting on that run and closes the prompt. Previously approved units keep going. A later batch can ask again. Only the newest fan-out can flag the thread, but older pending approvals stay above the composer.

To change a split that hasn't started, tell the agent what to change and the card updates. Choose **Discard** to drop the units that wait for your OK. It does not ask first. Finished, running and already approved units are not affected. If no others are left, the fan-out ends.

## Limitations

Coral and subagent threads cannot lead a fan-out. Start it from a main thread on another provider.
