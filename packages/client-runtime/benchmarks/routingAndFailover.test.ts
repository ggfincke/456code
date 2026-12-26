import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { FakeWebSocket } from "../testkit/FakeHost.ts";
import * as Story from "../testkit/story/Story.ts";

interface RoutingBenchmarkMetric {
  readonly id: string;
  readonly label: string;
  readonly unit: "ms" | "count";
  readonly observed: number;
  readonly ceiling: number;
}

const ROUTING_CEILINGS = {
  "failover-lan-to-tailnet-ms": 4_000,
  "failover-open-sockets": 1,
  "flapping-lan-drops-in-10m": 2,
  "refused-lan-http-requests-in-30m": 15,
  "silent-lan-http-probes-in-30m": 10,
  "mobile-long-resume-dead-socket-ms": 1_500,
  "mobile-long-resume-open-sockets": 1,
  "cold-start-remembered-route-ms": 150,
  "cold-start-dual-lan-same-tier-ms": 150,
  "reconnect-silent-lan-answering-tailnet-ms": 500,
  "disposal-open-sockets-after-disable": 0,
  "disposal-idle-requests-in-5m": 0,
} as const;

function formatValue(value: number, unit: "ms" | "count"): string {
  return unit === "ms" ? `${value.toLocaleString("en-US")} ms` : value.toLocaleString("en-US");
}

function renderMarkdownReport(metrics: ReadonlyArray<RoutingBenchmarkMetric>): string {
  const lines = [
    "### Client multi-route failover, anti-flapping & connection hygiene",
    "",
    "| Metric | Observed | Ceiling | Headroom | Status |",
    "| --- | ---: | ---: | ---: | --- |",
  ];
  for (const m of metrics) {
    const headroom = m.ceiling - m.observed;
    const headroomText =
      headroom >= 0 ? `+${formatValue(headroom, m.unit)}` : `-${formatValue(-headroom, m.unit)}`;
    const status = m.observed <= m.ceiling ? "PASS" : "FAIL";
    lines.push(
      `| ${m.label} | ${formatValue(m.observed, m.unit)} | ${formatValue(m.ceiling, m.unit)} | ${headroomText} | ${status} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

const countOpenSockets = (sockets: ReadonlyArray<FakeWebSocket>) =>
  sockets.filter(
    (s) => s.readyState === FakeWebSocket.OPEN || s.readyState === FakeWebSocket.CONNECTING,
  ).length;

const measureTimeUntil = <E>(waiter: Effect.Effect<void, E>, stepMs: number, maxSteps: number) =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis;
    const fiber = yield* waiter.pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.forkScoped({ startImmediately: true }),
    );
    for (let i = 0; i < maxSteps && fiber.pollUnsafe() === undefined; i += 1) {
      yield* TestClock.adjust(`${stepMs} millis`);
    }
    if (fiber.pollUnsafe() === undefined) {
      yield* Fiber.interrupt(fiber);
      return yield* Effect.die(
        new Error(`measureTimeUntil exceeded virtual budget of ${stepMs * maxSteps} ms`),
      );
    }
    const doneAt = yield* Fiber.join(fiber);
    return doneAt - start;
  });

const measureLanToTailnetFailover = Effect.fn("routingBenchmark.lanToTailnetFailover")(
  function* () {
    const lanOrigin = "http://192.168.1.70:3773";
    const tailnetOrigin = "http://100.101.102.70:3773";
    const box = Story.Host.define("bench-tier2", {
      label: "LAN + Tailnet Box",
      httpBaseUrl: lanOrigin,
      aliasOrigins: [tailnetOrigin],
    });

    let lanToTailnetMs = 0;
    let maxOpenSockets = 0;

    yield* Story.make({
      name: "bench-lan-to-tailnet-failover",
      hosts: [box],
    })(
      Story.Client.registerBearer(box, {
        httpBaseUrl: lanOrigin,
        connectionId: "bearer:lan-tier2",
      }),
      Story.Client.registerBearer(box, {
        httpBaseUrl: tailnetOrigin,
        connectionId: "bearer:tail-tier2",
      }),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.do("blackhole LAN -> failover to Tailnet", (state) =>
        Effect.gen(function* () {
          const host = state.host(box);
          expect((yield* state.currentPrepared(box.environmentId))?.httpBaseUrl).toContain(
            lanOrigin,
          );

          // Blackhole LAN (leave home Wi-Fi) + network-changed -> failover to Tailnet.
          host.endpointBehavior(lanOrigin).httpSilent = true;
          host.endpointBehavior(lanOrigin).socketSilent = true;
          yield* state.platform.emitWakeup("network-changed");
          lanToTailnetMs = yield* measureTimeUntil(
            state
              .awaitState(box.environmentId, (s) => s.phase === "connected" && s.generation >= 2)
              .pipe(Effect.asVoid),
            100,
            400,
          );
          expect((yield* state.currentPrepared(box.environmentId))?.httpBaseUrl).toContain(
            tailnetOrigin,
          );
          yield* TestClock.adjust("500 millis");
          maxOpenSockets = Math.max(maxOpenSockets, countOpenSockets(host.sockets));
        }),
      ),
    );

    return { lanToTailnetMs, maxOpenSockets };
  },
);

const measureFlappingLanOver10m = Effect.fn("routingBenchmark.flappingLan")(function* () {
  const lanOrigin = "http://192.168.1.71:3773";
  const tailnetOrigin = "http://100.101.102.71:3773";
  const box = Story.Host.define("bench-flap", {
    label: "Flapping LAN Box",
    httpBaseUrl: lanOrigin,
    aliasOrigins: [tailnetOrigin],
  });

  let lanDropsIn10m = 0;

  yield* Story.make({
    name: "bench-flapping-lan",
    hosts: [box],
  })(
    Story.do(
      "start on Tailnet while LAN is down, then make LAN flap every 500ms for 10m",
      (state) =>
        Effect.gen(function* () {
          const host = state.host(box);
          host.endpointBehavior(lanOrigin).httpSilent = true;
          host.endpointBehavior(lanOrigin).socketSilent = true;
          yield* Story.Client.registerBearer(box, {
            httpBaseUrl: lanOrigin,
            connectionId: "bearer:lan-flap",
          }).run(state);
          yield* Story.Client.registerBearer(box, {
            httpBaseUrl: tailnetOrigin,
            connectionId: "bearer:tail-flap",
          }).run(state);
          yield* TestClock.adjust("600 millis");
          yield* state.awaitState(box.environmentId, (s) => s.phase === "connected");
          expect((yield* state.currentPrepared(box.environmentId))?.httpBaseUrl).toContain(
            tailnetOrigin,
          );

          // LAN starts answering HTTP 200 and opening WS, then drops 500ms after connecting.
          host.endpointBehavior(lanOrigin).httpSilent = false;
          host.endpointBehavior(lanOrigin).socketSilent = false;
          yield* state.platform.emitWakeup("network-changed");

          // Simulate 10 minutes in 400ms steps (< ROUTE_CHECK_HEAD_START_MS = 500ms so async LAN
          // descriptor fetches settle before head-start expires): whenever connected on LAN, drop it.
          let tailnetConnectedSteps = 0;
          for (let step = 0; step < 1_500; step += 1) {
            yield* TestClock.adjust("400 millis");
            const s = yield* state.currentState(box.environmentId);
            const p = yield* state.currentPrepared(box.environmentId);
            if (s?.phase === "connected" && p?.httpBaseUrl.includes(tailnetOrigin)) {
              tailnetConnectedSteps += 1;
            }
            if (s?.phase === "connected" && p?.httpBaseUrl.includes(lanOrigin)) {
              const openLan = host.sockets.filter(
                (sock) =>
                  sock.origin.replace(/^ws/, "http") === lanOrigin &&
                  sock.readyState === FakeWebSocket.OPEN,
              );
              if (openLan.length > 0) {
                host.dropSockets({ origin: lanOrigin, code: 1006, reason: "flaky-lan" });
                lanDropsIn10m += 1;
              }
            }
          }
          expect(lanDropsIn10m).toBeGreaterThanOrEqual(1);
          expect(tailnetConnectedSteps).toBeGreaterThanOrEqual(1_400);
        }),
    ),
  );

  return lanDropsIn10m;
});

const measureRefusedLanProbesIn30m = Effect.fn("routingBenchmark.refusedLan30m")(function* () {
  const lanOrigin = "http://192.168.1.72:3773";
  const tailnetOrigin = "http://100.101.102.72:3773";
  const box = Story.Host.define("bench-refused-30m", {
    label: "Refused LAN Box",
    httpBaseUrl: lanOrigin,
    aliasOrigins: [tailnetOrigin],
  });

  let refusedLanHttpRequests = 0;

  yield* Story.make({
    name: "bench-refused-lan-30m",
    hosts: [box],
  })(
    Story.do(
      "connect on Tailnet while LAN refuses ws-ticket with 401 and measure probes over 30m",
      (state) =>
        Effect.gen(function* () {
          const host = state.host(box);
          let ticketCount = 0;
          host.setHttpHandler("/api/auth/websocket-ticket/rpc", ({ url }) =>
            url.origin === lanOrigin
              ? Effect.succeed(
                  Response.json(
                    {
                      _tag: "EnvironmentAuthInvalidError",
                      code: "auth_invalid",
                      reason: "invalid_credential",
                      credentialFailureReason: "session_revoked",
                      traceId: "trace-refused-bench",
                    },
                    { status: 401 },
                  ),
                )
              : Effect.succeed(
                  Response.json({
                    ticket: `tailnet-ticket-${++ticketCount}`,
                    expiresAt: "2099-01-01T00:00:00.000Z",
                  }),
                ),
          );
          yield* Story.Client.registerBearer(box, {
            httpBaseUrl: lanOrigin,
            connectionId: "bearer:lan-refused",
          }).run(state);
          yield* Story.Client.registerBearer(box, {
            httpBaseUrl: tailnetOrigin,
            connectionId: "bearer:tail-refused",
          }).run(state);
          yield* TestClock.adjust("600 millis");
          yield* state.awaitState(box.environmentId, (s) => s.phase === "connected");
          expect((yield* state.currentPrepared(box.environmentId))?.httpBaseUrl).toContain(
            tailnetOrigin,
          );

          const countLanHttp = () =>
            host.httpRequests.filter((r) => new URL(r.url).origin === lanOrigin).length;
          const before = countLanHttp();
          for (let m = 0; m < 30; m += 1) {
            yield* TestClock.adjust("1 minute");
          }
          refusedLanHttpRequests = countLanHttp() - before;
        }),
    ),
  );

  return refusedLanHttpRequests;
});

const measureSilentLanProbesIn30m = Effect.fn("routingBenchmark.silentLan30m")(function* () {
  const lanOrigin = "http://192.168.1.73:3773";
  const tailnetOrigin = "http://100.101.102.73:3773";
  const box = Story.Host.define("bench-silent-30m", {
    label: "Silent LAN Box",
    httpBaseUrl: lanOrigin,
    aliasOrigins: [tailnetOrigin],
  });

  let silentLanProbes = 0;

  yield* Story.make({
    name: "bench-silent-lan-30m",
    hosts: [box],
  })(
    Story.do("connect on Tailnet while LAN is silent and measure probes over 30m", (state) =>
      Effect.gen(function* () {
        const host = state.host(box);
        host.endpointBehavior(lanOrigin).httpSilent = true;
        host.endpointBehavior(lanOrigin).socketSilent = true;

        yield* Story.Client.registerBearer(box, {
          httpBaseUrl: lanOrigin,
          connectionId: "bearer:lan-silent",
        }).run(state);
        yield* Story.Client.registerBearer(box, {
          httpBaseUrl: tailnetOrigin,
          connectionId: "bearer:tail-silent",
        }).run(state);
        yield* TestClock.adjust("600 millis");
        yield* state.awaitState(box.environmentId, (s) => s.phase === "connected");
        // Drain initial 2.5s route-check fibers before starting the 30-minute steady-state count.
        yield* TestClock.adjust("3 seconds");

        const countLanHttp = () =>
          host.httpRequests.filter((r) => new URL(r.url).origin === lanOrigin).length;
        const before = countLanHttp();
        for (let m = 0; m < 30; m += 1) {
          yield* TestClock.adjust("1 minute");
        }
        silentLanProbes = countLanHttp() - before;
      }),
    ),
  );

  return silentLanProbes;
});

const measureMobileLongResumeDeadSocket = Effect.fn("routingBenchmark.mobileLongResume")(
  function* () {
    const lanOrigin = "http://192.168.1.75:3773";
    const box = Story.Host.define("bench-mobile-resume", {
      label: "Mobile Resume Box",
      httpBaseUrl: lanOrigin,
    });

    let resumeMs = 0;
    let openSocketsAfter = 0;

    yield* Story.make({ name: "bench-mobile-long-resume", hosts: [box] })(
      Story.Client.registerBearer(box, { httpBaseUrl: lanOrigin }),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.do(
        "kill live socket silently, fire application-active-long, measure recovery ms + socket disposal",
        (state) =>
          Effect.gen(function* () {
            const host = state.host(box);
            // Simulate OS killing the suspended socket silently while the host itself is reachable.
            host.setProbeBehavior({ mode: "silent" });
            host.endpointBehavior(lanOrigin).suppressPong = true;
            yield* state.platform.emitWakeup("application-active-long");
            resumeMs = yield* measureTimeUntil(
              state
                .awaitState(box.environmentId, (s) => s.phase === "connected" && s.generation >= 2)
                .pipe(Effect.asVoid),
              50,
              100,
            );
            yield* TestClock.adjust("500 millis");
            openSocketsAfter = countOpenSockets(host.sockets);
          }),
      ),
    );

    return { resumeMs, openSocketsAfter };
  },
);

const measureDisposalHygiene = Effect.fn("routingBenchmark.disposalHygiene")(function* () {
  const lanOrigin = "http://192.168.1.76:3773";
  const tailnetOrigin = "http://100.101.102.76:3773";
  const box = Story.Host.define("bench-dispose", {
    label: "Disposal Hygiene Box",
    httpBaseUrl: lanOrigin,
    aliasOrigins: [tailnetOrigin],
  });

  let openSocketsAfterDisable = 0;
  let idleRequestsIn5m = 0;

  yield* Story.make({
    name: "bench-disposal-hygiene",
    hosts: [box],
  })(
    Story.Client.registerBearer(box, { httpBaseUrl: lanOrigin, connectionId: "bearer:lan-disp" }),
    Story.Client.registerBearer(box, {
      httpBaseUrl: tailnetOrigin,
      connectionId: "bearer:tail-disp",
    }),
    Story.Client.awaitConnected(box, { minGeneration: 1 }),
    Story.do(
      "toggle enable/disable 3x, disable permanently, verify 0 sockets and 0 idle requests over 5m",
      (state) =>
        Effect.gen(function* () {
          const host = state.host(box);
          for (let i = 0; i < 3; i += 1) {
            yield* state.registry().setEnabled(box.environmentId, false);
            yield* state.awaitState(box.environmentId, (s) => s.phase === "available");
            yield* state.registry().setEnabled(box.environmentId, true);
            yield* state.awaitState(box.environmentId, (s) => s.phase === "connected");
          }
          yield* state.registry().setEnabled(box.environmentId, false);
          yield* state.awaitState(box.environmentId, (s) => s.phase === "available");
          yield* TestClock.adjust("1 second");

          openSocketsAfterDisable = countOpenSockets(host.sockets);
          const httpBefore = host.httpRequests.length;
          const socketsBefore = host.sockets.length;
          for (let m = 0; m < 5; m += 1) {
            yield* TestClock.adjust("1 minute");
          }
          idleRequestsIn5m =
            host.httpRequests.length - httpBefore + (host.sockets.length - socketsBefore);
        }),
    ),
  );

  return { openSocketsAfterDisable, idleRequestsIn5m };
});

const measureColdStartRouteMemory = Effect.fn("routingBenchmark.coldStartRouteMemory")(
  function* () {
    const officeWorkLan = "http://192.168.10.50:3773";
    const officeTailnetOrigin = "http://100.101.102.50:3773";
    const dualWorkLan = "http://192.168.10.51:3773";
    const dualHomeLan = "http://192.168.1.51:3773";
    const officeBox = Story.Host.define("bench-coldstart-office", {
      label: "Office Box",
      httpBaseUrl: officeWorkLan,
      aliasOrigins: [officeTailnetOrigin],
    });
    const dualLanBox = Story.Host.define("bench-coldstart-duallan", {
      label: "Dual LAN Box",
      httpBaseUrl: dualWorkLan,
      aliasOrigins: [dualHomeLan],
    });

    let rememberedReloadMs = 0;
    let dualLanColdStartMs = 0;

    yield* Story.make({
      name: "bench-cold-start-route-memory",
      hosts: [officeBox, dualLanBox],
    })(
      Story.do(
        "connect at home over Tailnet, reload app, and verify 0ms cold-start skip",
        (state) =>
          Effect.gen(function* () {
            const officeHost = state.host(officeBox);
            officeHost.endpointBehavior(officeWorkLan).httpSilent = true;
            officeHost.endpointBehavior(officeWorkLan).socketSilent = true;

            // First session at home: pays the 500ms work-LAN head start once, lands on Tailnet.
            yield* Story.Client.registerBearer(officeBox, {
              httpBaseUrl: officeWorkLan,
              connectionId: "bearer:work-lan",
            }).run(state);
            yield* Story.Client.registerBearer(officeBox, {
              httpBaseUrl: officeTailnetOrigin,
              connectionId: "bearer:office-tailnet",
            }).run(state);
            yield* TestClock.adjust("600 millis");
            yield* state.awaitState(officeBox.environmentId, (s) => s.phase === "connected");
            expect((yield* state.currentPrepared(officeBox.environmentId))?.httpBaseUrl).toContain(
              officeTailnetOrigin,
            );
            yield* state.storage.awaitLastConnectedRoute(
              officeBox.environmentId,
              "bearer:office-tailnet",
            );

            // Simulate reopening the phone app at home: must skip the 500ms dead work-LAN wait.
            yield* state.restart();
            rememberedReloadMs = yield* measureTimeUntil(
              state
                .awaitState(officeBox.environmentId, (s) => s.phase === "connected")
                .pipe(Effect.asVoid),
              25,
              80,
            );
            expect((yield* state.currentPrepared(officeBox.environmentId))?.httpBaseUrl).toContain(
              officeTailnetOrigin,
            );

            // Arrive back at the office: background check after cold-start upgrades back to work-LAN
            // and remembers it for subsequent office opens.
            officeHost.endpointBehavior(officeWorkLan).httpSilent = false;
            officeHost.endpointBehavior(officeWorkLan).socketSilent = false;
            yield* state.restart();
            yield* state.awaitState(officeBox.environmentId, (s) => s.phase === "connected");
            yield* TestClock.adjust("200 millis");
            yield* state.awaitState(
              officeBox.environmentId,
              (s) => s.phase === "connected" && s.generation >= 2,
            );
            expect((yield* state.currentPrepared(officeBox.environmentId))?.httpBaseUrl).toContain(
              officeWorkLan,
            );
            yield* state.storage.awaitLastConnectedRoute(
              officeBox.environmentId,
              "bearer:work-lan",
            );
          }),
      ),
      Story.do(
        "cold-start dual-LAN box ([work-LAN silent, home-LAN fast]) races same tier in <100ms",
        (state) =>
          Effect.gen(function* () {
            const dualHost = state.host(dualLanBox);
            dualHost.endpointBehavior(dualWorkLan).httpSilent = true;
            dualHost.endpointBehavior(dualWorkLan).socketSilent = true;

            yield* Story.Client.registerBearer(dualLanBox, {
              httpBaseUrl: dualHomeLan,
              connectionId: "bearer:dual-home-lan",
            }).run(state);
            yield* Story.Client.registerBearer(dualLanBox, {
              httpBaseUrl: dualWorkLan,
              connectionId: "bearer:dual-work-lan",
            }).run(state);
            expect(state.storage.targetsByEnv.get(dualLanBox.environmentId)?.[0]).toMatchObject({
              _tag: "BearerConnectionTarget",
              connectionId: "bearer:dual-work-lan",
            });
            state.storage.lastConnectedRoutes.delete(dualLanBox.environmentId);
            yield* state.restart();

            dualLanColdStartMs = yield* measureTimeUntil(
              state
                .awaitState(dualLanBox.environmentId, (s) => s.phase === "connected")
                .pipe(Effect.asVoid),
              25,
              80,
            );
            expect((yield* state.currentPrepared(dualLanBox.environmentId))?.httpBaseUrl).toContain(
              dualHomeLan,
            );
          }),
      ),
    );

    return { rememberedReloadMs, dualLanColdStartMs };
  },
);

const measureReconnectPastSilentLan = Effect.fn("routingBenchmark.reconnectPastSilentLan")(
  function* () {
    const lanOrigin = "http://192.168.1.60:3773";
    const tailnetOrigin = "http://100.101.102.60:3773";
    const box = Story.Host.define("bench-silent-lan", {
      label: "Firewalled Box",
      httpBaseUrl: lanOrigin,
      aliasOrigins: [tailnetOrigin],
    });

    let silentLanMs = 0;

    yield* Story.make({ name: "bench-reconnect-past-silent-lan", hosts: [box] })(
      Story.Client.registerBearer(box, {
        httpBaseUrl: lanOrigin,
        connectionId: "bearer:lan-60",
      }),
      Story.Client.registerBearer(box, {
        httpBaseUrl: tailnetOrigin,
        connectionId: "bearer:tailnet-60",
      }),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.do("keep a LAN just behind the tailnet, then reconnect once it is silent", (state) =>
        Effect.gen(function* () {
          const host = state.host(box);
          const lan = host.endpointBehavior(lanOrigin);
          const reconnect = Effect.fnUntraced(function* (generation: number) {
            // An older session is stable, so losing it does not cool its route down.
            yield* TestClock.adjust("31 seconds");
            for (const socket of host.sockets) {
              if (socket.readyState === FakeWebSocket.OPEN) socket.close(1012);
            }
            yield* state.platform.emitWakeup("application-active-long");
            return yield* measureTimeUntil(
              state
                .awaitState(
                  box.environmentId,
                  (s) => s.phase === "connected" && s.generation >= generation,
                )
                .pipe(Effect.asVoid),
              10,
              200,
            );
          });
          host.endpointBehavior(tailnetOrigin).httpDelay = "100 millis";
          lan.httpDelay = "160 millis";
          yield* reconnect(2);
          expect((yield* state.currentPrepared(box.environmentId))?.httpBaseUrl).toContain(
            lanOrigin,
          );

          lan.httpSilent = true;
          silentLanMs = yield* reconnect(3);
          expect((yield* state.currentPrepared(box.environmentId))?.httpBaseUrl).toContain(
            tailnetOrigin,
          );
        }),
      ),
    );

    return silentLanMs;
  },
);

describe("client multi-route failover, anti-flapping & connection hygiene benchmark", () => {
  it.effect("measures routing failover, anti-flapping, resume, and disposal ceilings", () =>
    Effect.gen(function* () {
      const failover = yield* measureLanToTailnetFailover();
      const flappingDrops = yield* measureFlappingLanOver10m();
      const refusedLanHttp = yield* measureRefusedLanProbesIn30m();
      const silentLanProbes = yield* measureSilentLanProbesIn30m();
      const mobileResume = yield* measureMobileLongResumeDeadSocket();
      const coldStart = yield* measureColdStartRouteMemory();
      const silentLanMs = yield* measureReconnectPastSilentLan();
      const disposal = yield* measureDisposalHygiene();

      const metrics: ReadonlyArray<RoutingBenchmarkMetric> = [
        {
          id: "failover-lan-to-tailnet-ms",
          label: "LAN -> Tailnet failover time on blackhole + network-changed",
          unit: "ms",
          observed: failover.lanToTailnetMs,
          ceiling: ROUTING_CEILINGS["failover-lan-to-tailnet-ms"],
        },
        {
          id: "failover-open-sockets",
          label: "Max open sockets after LAN -> Tailnet failover",
          unit: "count",
          observed: failover.maxOpenSockets,
          ceiling: ROUTING_CEILINGS["failover-open-sockets"],
        },
        {
          id: "flapping-lan-drops-in-10m",
          label: "Flapping LAN connect/drop cycles over 10m (with healthy Tailnet)",
          unit: "count",
          observed: flappingDrops,
          ceiling: ROUTING_CEILINGS["flapping-lan-drops-in-10m"],
        },
        {
          id: "refused-lan-http-requests-in-30m",
          label: "HTTP requests sent to 401-refused LAN over 30m Tailnet session",
          unit: "count",
          observed: refusedLanHttp,
          ceiling: ROUTING_CEILINGS["refused-lan-http-requests-in-30m"],
        },
        {
          id: "silent-lan-http-probes-in-30m",
          label: "HTTP probes sent to silent LAN over 30m Tailnet session",
          unit: "count",
          observed: silentLanProbes,
          ceiling: ROUTING_CEILINGS["silent-lan-http-probes-in-30m"],
        },
        {
          id: "mobile-long-resume-dead-socket-ms",
          label: "Mobile long-resume recovery time against silently dead socket",
          unit: "ms",
          observed: mobileResume.resumeMs,
          ceiling: ROUTING_CEILINGS["mobile-long-resume-dead-socket-ms"],
        },
        {
          id: "mobile-long-resume-open-sockets",
          label: "Open sockets remaining after mobile long-resume replacement",
          unit: "count",
          observed: mobileResume.openSocketsAfter,
          ceiling: ROUTING_CEILINGS["mobile-long-resume-open-sockets"],
        },
        {
          id: "cold-start-remembered-route-ms",
          label: "Cold-start connect latency at home with remembered Tailnet (dead work LAN)",
          unit: "ms",
          observed: coldStart.rememberedReloadMs,
          ceiling: ROUTING_CEILINGS["cold-start-remembered-route-ms"],
        },
        {
          id: "cold-start-dual-lan-same-tier-ms",
          label: "First cold-start connect latency with [silent work LAN, fast home LAN]",
          unit: "ms",
          observed: coldStart.dualLanColdStartMs,
          ceiling: ROUTING_CEILINGS["cold-start-dual-lan-same-tier-ms"],
        },
        {
          id: "reconnect-silent-lan-answering-tailnet-ms",
          label: "Reconnect latency with [silent LAN, tailnet answering in 100 ms]",
          unit: "ms",
          observed: silentLanMs,
          ceiling: ROUTING_CEILINGS["reconnect-silent-lan-answering-tailnet-ms"],
        },
        {
          id: "disposal-open-sockets-after-disable",
          label: "Open sockets remaining after 3x toggle + disable",
          unit: "count",
          observed: disposal.openSocketsAfterDisable,
          ceiling: ROUTING_CEILINGS["disposal-open-sockets-after-disable"],
        },
        {
          id: "disposal-idle-requests-in-5m",
          label: "HTTP/WS requests sent over 5m while disabled",
          unit: "count",
          observed: disposal.idleRequestsIn5m,
          ceiling: ROUTING_CEILINGS["disposal-idle-requests-in-5m"],
        },
      ];

      process.stdout.write(`${renderMarkdownReport(metrics)}\n`);

      const violations = metrics
        .filter((m) => m.observed > m.ceiling)
        .map(
          (m) =>
            `${m.id}: observed ${formatValue(m.observed, m.unit)} > ceiling ${formatValue(m.ceiling, m.unit)}`,
        );
      expect(violations).toEqual([]);
    }),
  );
});
