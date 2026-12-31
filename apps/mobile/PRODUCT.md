# Product

<!-- impeccable:product-schema 1 -->

This is the 456code iPhone app. Read the [root product record](../../PRODUCT.md) first: its purpose, positioning, brand, evidence and principles all apply here, and so does its note that this is intended behavior, not a verified claim. This file only adds what differs on iOS. The [guiding principles](../../docs/principles.md) win over both.

## Platform

ios

## Users

The same one person, me, away from the desk or switching over from the Mac. The job is to check on agents running on furnace, answer approvals and questions, interrupt or start work, and read results.

## Product Purpose

The iPhone app is a primary client, not a companion to the desktop app. Starting work, reading progress, answering approvals, interrupting and returning to results must all work here.

## Operating Context

- It is a remote client. Agents, files and credentials stay on the host, reached over a private network or tailnet.
- Connections drop and come back. The app has to recover the real state, including pending approvals, when it reconnects.
- iPhone comes first. The app also runs on iPad, where support follows useful upstream work and full parity isn't a goal.

## Capabilities and Constraints

- React Native, iOS only. There is no Android client.
- Layout decisions belong to the layers described in [Mobile layout](../../docs/internals/11_mobile-layout.md). A feature screen doesn't ask which platform or window width it is on.
- Personal design changes go in `apps/mobile/src/fincke`. Logic shared with web lives in `packages/client-runtime` and `packages/shared`.
- The interface doesn't have to match web, but a feature that skips iPhone should say so.

## Accessibility & Inclusion

Undecided: no conformance standard has been set.
