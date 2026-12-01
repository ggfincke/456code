# Install 456code

Install the Mac or Linux desktop app using a [locally built artifact](../operations/release.md#build-desktop-artifacts). For the native iPhone client, see the [iPhone build and update instructions](../operations/release.md#iphone).

## Command line

The desktop app includes the `t3` command. To run a
server without it, build from source with `vp`, which provides the Node version it
needs:

```bash
git clone https://github.com/ggfincke/456code
cd 456code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

| Task                                  | Command     |
| ------------------------------------- | ----------- |
| Start the server and open the web app | `t3`        |
| Start the server without a browser    | `t3 serve`  |
| Inspect and reclaim database space    | `t3 doctor` |

Run `t3 help` or `t3 --help` for the full reference. To start in a new working
directory, use an explicit path such as `t3 ./my-project`. A bare directory name
is accepted only if it already exists.

If `t3` or `t3 start` reports an already running server, run the `t3 pair`
command it names and open the pairing URL to connect to that server. Stop it
before starting a replacement, or use a different `--base-dir` for an
independent server.

## Connect a client

The Mac app connects to furnace by default. You can enable a local Mac environment explicitly. Pair an iPhone or browser using the host’s [private network address and pairing code](./remote-access.md).

## Providers

Configure an authenticated provider on the host that will run your threads. The provider guides cover [Codex](./providers-codex.md), [Claude](./providers-claude.md), [Coral](../operations/coral-setup.md), [Antigravity](./providers-antigravity.md), [Cursor](./cursor.md) and [ACP providers](./providers-acp.md), including GitHub Copilot.

### Provider check timeouts

If a provider works in its CLI but 456code reports a timeout while checking it,
allow more time in the T3 server's environment. For example, give Codex and
Claude readiness checks 60 seconds:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 t3 serve
```

For a remote environment, set these on the machine running the T3 server.
Keep them in your launcher or service configuration to retain them across
updates, then restart the server. For systemd, add
`Environment=T3CODE_CODEX_PROBE_TIMEOUT_MS=60000` under `[Service]` in a service
override, reload systemd, and restart the service. Provider instances can also
set their own overrides in Settings → Providers.

Each variable extends that provider's readiness-probe deadlines; a phase whose
default is already longer keeps its default. Providers with several phases can
take longer than one deadline in total. Values must be whole milliseconds no
greater than 2147483647; unset or invalid values keep the defaults.

| Provider            | Environment variable                   |
| ------------------- | -------------------------------------- |
| Codex               | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude              | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Cursor              | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity         | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro                | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx                  | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi                  | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code           | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode            | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry agents | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

Longer deadlines also take longer to report a stalled check. These overrides
cover readiness and discovery, including OpenCode server startup. Usage and
config enrichment retain their own shorter limits. Turn execution, package
installation, update checks, and shutdown limits keep their existing behavior.
