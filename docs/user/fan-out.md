# Fan out a job to several agents

Put `$fan-out` in a message to split one job between several agents. The agent you send it to leads: it splits the job into units, 456code runs each one with the models you picked, and the lead checks the results and reports back.

`/fan-out` works too. Sent without a job, it fans out the work you have been discussing. You can also just ask for parallel agents in your own words, which uses the thread's last lineup or the one in Settings.

## Pick a lineup

With `$fan-out` in your draft, a **Fan-out** chip shows what will run. Send it as is, or open the chip to change it:

- **Aggression**: How much ground to cover inside the job.
- **Workers**: The model that does the work.
- **Cross-check**: A fresh agent checks finished work, on a different model when one is available. You can turn it off.
- **Final review**: One review of the whole result, once fixes are in. It is off unless you turn it on.
- **Review split before launch**: Always wait for your OK before any agent starts.

A new thread starts with the lineup in **Settings → Models & agents → Fan-out** (on mobile, under **Settings → Models & agents → New threads**). There you can also set the order of models to use when one runs out of usage. A thread then remembers the lineup of its last fan-out.

## Aggression levels

| Level          | What it covers                                                     | How cross-checks run                             |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------ |
| **Light**      | The main parts, in a few big units                                 | Only units where a mistake would be costly       |
| **Normal**     | Every part of the job, in one pass                                 | In groups, once the work is done                 |
| **Aggressive** | Edge cases and nearby code too, in small units, with a second pass | Each unit on its own                             |
| **Max**        | Every angle, with more passes until one finds nothing new          | Each unit on its own, plus how they fit together |

A higher level uses more agents and more usage. It never widens the job: problems outside it are reported, not fixed.

## Follow the run

A card under your message lists every unit with its model and status. Open a unit to see its thread. Large runs start in batches, and you can change the model of a unit that is still waiting. **Stop all** asks first, then cancels the unfinished units and keeps finished work. A stopped run can't be restarted.

Units use the lead thread's [permission mode](./permission-modes.md). The card marks a unit that needs an approval or has a question. Open the unit to answer.

## When a model can't finish

- **Out of usage**: The next model in your order takes over. If none is left, the unit stops and shows **Out of usage**. Choose **Send to next model** once one has usage again.
- **Refused or failed**: The unit stops and the others keep going. Choose **Send to next model** on the card to hand it on, as long as your order has a model it has not tried.
- **Unchecked**: None of the models for that check or final review was available. If only the model that did the work is available, a fresh agent on it does the check, and the card says so.

## When it waits for your OK

A run holds until you choose **Start** on the card when:

- **Review split before launch** is on.
- The job could reasonably be split another way.
- It would act on an audit you haven't approved.
- It would open a branch or pull request per unit.
- It grew past double its first split. Units already running keep going.

To change a split that hasn't started, tell the agent what to change and the card updates. Choose **Discard** to drop the units that wait for your OK. It does not ask first. Finished, running and already approved units are not affected. If no others are left, the fan-out ends.

## Limitations

Coral and subagent threads cannot lead a fan-out. Start it from a main thread on another provider.
