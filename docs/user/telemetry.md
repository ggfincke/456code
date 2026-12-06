# Diagnostics and resource monitoring

456code keeps useful logs, traces, and resource monitoring on the host that owns the work. Browser diagnostic traces are sent to the connected host. Product usage analytics and automatic vendor relay trace exports are removed; no analytics opt-out setting is needed.

Diagnostics leave the host only when you explicitly configure an export destination. Provider processes and external features have their own network behavior.

## Export diagnostics to your own receiver

To send traces, metrics, or logs to an OpenTelemetry receiver, open
**Settings > Maintenance > Diagnostics**, select an environment, and enter each signal's OTLP HTTP
endpoint under **OpenTelemetry export** (for example `http://localhost:4318/v1/traces`). Save, then
restart that environment's server. The receiver must be reachable from the server's machine.
**Test** sends an empty export from the server to check an endpoint before or after you save it;
saved endpoints are checked when the section opens. Checks send authentication headers only to
the signal's currently running endpoint and do not follow redirects. To check a new endpoint
that requires authentication, set it with the environment variables below and restart the server first.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` environment variables override the saved
settings. An overridden signal shows **Set by environment** and names the variable that set it, and its
**Test** checks the running endpoint instead of the field. Endpoints saved here are sent without
headers. For a receiver that needs authentication, set its endpoint with `T3CODE_OTLP_*_URL` plus
`T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_*`, which takes its headers and protocol from
`OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_EXPORTER_OTLP_PROTOCOL`. Set
`T3CODE_OTLP_PROTOCOL=http/protobuf` for receivers that do not accept JSON.
