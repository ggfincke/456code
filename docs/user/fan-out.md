# Fan out a job to several agents

Turn on **Fan-out** in the composer toolbar to split one job between several agents. The agent you send it to leads: it splits the job into units, 456code runs each one with the models you picked, and the lead checks the results and reports back.

Typing `$fan-out` or `/fan-out` in your message works too. Sent without a job, it fans out the work you have been discussing. You can also just ask for parallel agents in your own words, which uses the same lineup a new fan-out starts with.

## Pick a lineup

Choose **Fan-out** to inspect the lineup. Turn on **Use Fan-out for this draft** when you want the next message to start a fan-out. Closing the panel leaves the switch as you set it. Turning it off keeps the rest of your draft.

- **Aggression**: How finely to split the job, and how many agents work at once.
- **Workers**: The models that do the work. Check more than one to share the units between them. Unchecked models are backups.
- **Cross-check**: A fresh agent checks finished units. It is off unless you turn it on.
- **Final review**: One review of the whole result. It is on by default.
- **Review split before launch**: Always wait for your OK before any agent starts.

Cross-checks and final reviews each use the first available model in their own list, even if it also did the work. The card shows when a fresh agent uses the same model.

Every fan-out starts from the lineup in **Settings → Models & agents → Fan-out** (on mobile, under **Settings → Models & agents → New threads**), with the models you last sent. **Recent** brings back an earlier set of models. Recent sets are kept per environment, so they are the same in every thread and on every device connected to it. Changing the models in Settings makes those the next ones again.

## Share the work between models

With more than one worker checked, choose how the units are split:

- **Even**: Each checked model gets about the same number of units.
- **Custom**: Set a weight for each checked model. For example, give Opus 3 and Astra 1 to target 75% and 25% of the units. The actual split depends on how many units there are and which models are available.

Where **Custom** isn't available, such as on an environment that hasn't been updated yet, you can choose **Mostly** one model instead. That model gets twice as many units as each of the others.

456code hands out the units. To put a model on a certain part, say so in your message, such as "Opus on the UI". The agent stops and asks if you want work done by a model that isn't checked. When a worker is unavailable or runs out of usage, the remaining eligible workers take over before the backups do. The lineup shows which models can run and why others are unavailable.

## Get another take on a unit

A lane has another model do its own take on one unit. It only reads and reports, and the takes stay separate in the final report. To ask several models one question and get a single recommendation, use `/consult`.

Choose **+ Lane** on a unit's row while it is waiting or running, or ask for one in your message. The model must be in the run's **Workers** list and not already on that unit.

## Aggression levels

| Level          | How it splits the job                      | Most agents at once |
| -------------- | ------------------------------------------ | ------------------- |
| **Light**      | A few big units                            | 4                   |
| **Normal**     | One unit per real piece of work            | 8                   |
| **Aggressive** | Small, specific units                      | 16                  |
| **Max**        | The smallest units that stand on their own | 24                  |

**Aggressive** is the default. The last column is a ceiling, not a target: a small job uses fewer agents, and extra units wait their turn.

On **Aggressive** and **Max**, the agent adds the next piece of the job as units finish. On **Light** and **Normal**, it adds units only for steps the job still has, or when you ask.

A higher level never widens the job, and it never adds reviews or repeat passes. Problems outside the job are reported, not fixed. To change how much agents read and test, use [Depth](./composer.md#depth).

## Choose what gets reviewed

**Cross-check** is separate from aggression and from the models you rank for it:

- **Off**: No cross-checks. This is the default.
- **Risky only**: Only units where a mistake would be costly.
- **Batched**: Every unit, in groups of up to five.
- **Every unit**: Every unit on its own.

The **final review** runs once for the whole job, after all the work is put together and before the tests. Problems it finds are fixed without a second final review.

With cross-checks off and the final review on, you get one review per job. Try **Risky only** when a few parts matter more than the rest, such as sign-in or stored data.

## Plan first, then fan out

While [Plan mode](./composer.md) is on, a fan-out only researches: its agents read and report instead of editing.

When the plan is ready, the arrow implements it with the thread's own agent. The split icon opens the lineup with your aggression level from Settings and the models you last sent. Turn on Fan-out for the draft to use that lineup. On mobile, the button is on the plan itself.

Change what you want, then send. Sending approves the plan, how it is split and the models, so agents start right away. Send it as is: with more text, it is a new request. To go back, turn Fan-out off.

If you want a say in the split, ask for a plan that will be built with a fan-out, and the plan lists its units.

If Plan is turned back on during a build, running units finish and the rest pause. **Start** on the card turns Plan off and goes on.

## Follow the run

A card under your message lists every unit with its model and status. Open a unit to see its thread. Until a unit starts, you can change its model or split the waiting units between your workers again.

The card counts these separately, so you can see where the agents went:

- **Workers**: Units that do the job.
- **Reviews**: Cross-checks and the final review.
- **Lanes**: Extra takes you asked for.
- **Retries**: Times a unit moved to another model.

There are two ways to end a run early:

- **Finish current work**: Approved units finish, units still waiting for your OK are dropped, and no new ones are added. The agent then closes the job with its final review and tests.
- **Stop all**: Asks first, then cancels the unfinished units and keeps finished work. A stopped run can't be restarted.

Units use the lead thread's [permission mode](./permission-modes.md). The card marks a unit that needs an approval or has a question. Open the unit to answer.

## When the job is done

A group of units finishing doesn't mean the job is done. The agent goes on with the steps that are left, and holds the final review and the tests until the end:

- **An approved plan** is done when all its steps are finished and put together.
- **Open-ended work** is done when you say so. Until then, the agent reports and waits for you.

The job then closes in order: the final review, fixes, and the tests your [Depth](./composer.md#depth) asks for. Until then, units run only formatting, lint and type checks on what they changed. With **When** set to **As needed**, they can also run small tests that help them decide what to do next.

To test sooner, choose [Test now](./composer.md#test-before-the-job-is-done).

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
- New units take the job past twice the size of its first split, counted across all its fan-outs. Choosing **Start** resets that limit to twice the new total. Units that declined the work don't count.

The approval card lists only the work waiting for your OK. Choose **View full run** to inspect the whole split without scrolling back. **Start** approves all work currently waiting on that run and closes the prompt. Previously approved units keep going. A later batch can ask again. Only the newest fan-out can flag the thread, but older pending approvals stay above the composer.

To change a split that hasn't started, tell the agent what to change and the card updates. Choose **Discard** to drop the units that wait for your OK. It does not ask first. Finished, running and already approved units are not affected. If no others are left, the fan-out ends.

## Limitations

Coral and subagent threads cannot lead a fan-out. Start it from a main thread on another provider.

On an environment that hasn't been updated, `$fan-out` shows a chip in your draft instead of the toolbar control, and **Finish current work** isn't available.
