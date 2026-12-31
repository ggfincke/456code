# Product

<!-- impeccable:product-schema 1 -->

This is the product context for design work. It summarizes the [456code guiding principles](docs/principles.md), which are the authority. If the two disagree, follow the principles and fix this file.

Like the principles, it describes intended behavior. Check the current app before claiming any of it in copy.

`apps/web` and `apps/desktop` (which wraps web) use this record. The iPhone app has its own at [apps/mobile/PRODUCT.md](apps/mobile/PRODUCT.md).

## Platform

web

## Users

One person: me. I direct and supervise several coding agents across my own projects. They run primarily on furnace, my host machine, and I control them from my Mac, my iPhone or a browser.

The job is to start work, read progress, answer approvals, interrupt, and come back to results, from whichever device is at hand.

Other people may read or run the code. Their setups, support needs and configuration are not requirements.

## Product Purpose

456code is my personal agent orchestration platform. It puts the coding agents I already use behind one interface that I can reach from any of my devices.

It succeeds when work on furnace keeps going whichever client is open, approvals wait for me instead of getting lost, and reconnecting shows what really happened without starting duplicate work.

Autonomous teams coordinating their own work are not the main goal.

## Positioning

The host running an agent owns its execution, workspace, credentials and durable state. Clients only observe and control it, so closing one or losing connectivity doesn't cancel a running turn.

It runs my own provider subscriptions and local models side by side, with Coral as a first-class provider. It is meant to need no upstream account, relay or hosted app, and to send no usage analytics.

## Operating Context

- **Clients:** the Mac desktop app and native iPhone app are primary. Browser access must keep working. iPad follows useful upstream work. There is no Android client.
- **Default host:** clients connect to furnace. Hosting on the Mac is an explicit choice.
- **Connection:** private network or tailnet, including away from home. Reconnects and several clients open at once are normal.
- **Priority providers:** Codex, Claude, Coral, GitHub Copilot and Google Antigravity. Other working upstream providers can stay without equal priority.
- **Everyday surfaces:** threads and their sidebar, the composer, approvals, diffs, terminal, browser and device panels, usage, and settings. The [user guide](docs/user/README.md) covers what each one does.

## Capabilities and Constraints

- Performance, reliable state, clear permissions and simple operation come before feature breadth. Continuously repainting animations are not allowed.
- Upstream improvements are merged regularly, and that continues. Personal design changes go in fork-owned modules (`apps/web/src/fincke`, `apps/mobile/src/fincke`, `assets/fincke`) with the smallest possible hook into upstream files. See [Personal design changes](docs/operations/thin-fork.md#personal-design-changes).
- Controls come from `apps/web/src/components/ui`, and those components own their look. See [Web UI](docs/internals/10_web-ui.md).
- Provider limits are shown as they are. Don't advertise a capability a provider lacks.
- The interface is English only. Names and titles inside it can be in any language or direction.
- New composer actions stay small and visible, and don't move the existing controls.
- For a choice of taste, render mocks from the real interface first, then ask me to pick.
- Domain words (environment, project, thread, turn, provider, checkpoint) follow the [glossary](docs/internals/00_glossary.md).

## Brand Commitments

- The name is **456code**, always written that way, in every interface and message I see.
- 456code has its own identity. Keep T3 naming and branding to the practical minimum: don't add any, and drop what an upstream merge brings into anything visible. Commands, environment variables and stored identifiers may keep upstream names where renaming them would make merges harder for little benefit.
- 456code is derived from T3 Code under the MIT license. That attribution and the required license notices stay.
- The current look is not a commitment. New looks and bolder overhauls are welcome.
- Existing assets in `assets/fincke`: the ocean icon set, and the Teal Ocean (`fincke-ocean.json`) and Pink Ocean (`pink-ocean.json`) theme files.

## Evidence on Hand

- The running app and the [user guide](docs/user/README.md).
- There are no published releases, store listings, customers, testimonials, press or pricing. Never invent them.

## Product Principles

1. **Build for my workflow.** A feature needs a use I actually have. General-purpose configuration isn't a goal.
2. **The host is the source of truth.** Show real state, including interrupted, stale and waiting work. Don't imply a client holds something the server owns.
3. **Same core actions on Mac and iPhone.** Starting, reading, approving, interrupting and returning work on both. The interfaces don't have to match.

## Accessibility & Inclusion

Undecided: no conformance standard has been set.

Existing support to preserve: [screen reader announcements](docs/user/activity-log.md#screen-reader-announcements), [keyboard navigation of the whole workspace](docs/user/keyboard-focus.md), and respect for the system's reduced-motion setting.
