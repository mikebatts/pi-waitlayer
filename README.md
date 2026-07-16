# pi-waitlayer

A local-only attention ledger for the [Pi](https://pi.dev) coding agent. It answers one question: **what do my agent's waits actually cost me?** — measured in wall-clock seconds, split into thinking vs. tool time, kept entirely on your machine.

## Install

Copy the source into Pi's extensions directory:

```sh
mkdir -p ~/.pi/agent/extensions/waitlayer
cp src/*.ts ~/.pi/agent/extensions/waitlayer/
```

…or load it ad hoc for a single run:

```sh
pi -e ./src/index.ts
```

It has **no runtime dependencies** — only Node built-ins (`fs`, `path`, `os`, `crypto`). The `@earendil-works/*` packages in `devDependencies` are types and a test-time copy of Pi; nothing is imported at runtime except type-only declarations, which erase to nothing.

## The footer

While the agent is busy for more than two seconds, one quiet status line appears in the footer and updates about once a second:

```
◔ waiting 12s · today 14m
```

No popups, no notification spam. It clears when the agent settles, with a small hysteresis so brief think↔tool transitions don't make it flicker.

<!-- TODO: real footer screenshot -->

## The `/wait` report

Run `/wait` to render a report as a session entry (it does **not** enter the model's context):

```
WaitLayer — attention ledger

This session
  total wait      2m 14s  (18% of wall-clock)
  longest wait    47s
  think / tool    1m 30s / 44s
  waits           6

Today
  total wait      14m 2s
  think / tool    9m / 5m 2s

All time
  total wait      3h 12m
  think / tool    2h 1m / 1h 11m

By model (top 3)
  claude-opus-4    2h 40m
  claude-sonnet-4  28m
  gpt-5            4m
```

`/wait export` writes the same numbers as JSON to `~/.pi/waitlayer/export-<date>.json` and tells you the path.

<!-- TODO: real /wait screenshot -->

## Privacy

**Zero network. Zero telemetry. Everything stays on the machine.** Read the source — it's small.

Privacy here is structural, not a promise. The ledger at `~/.pi/waitlayer/ledger.jsonl` is append-only JSONL, and every line has exactly these keys and nothing else:

```jsonc
{
  "v": 1,            // schema version
  "ts": 1730000000000, // epoch ms
  "session": "496eece0e4d5", // first 12 hex of sha256(session file path) — opaque, non-reversible
  "event": "wait",
  "ms": 2071,        // whole milliseconds waited
  "kind": "think",   // "think" | "tool"
  "model": "moonshotai/kimi-k2.6" // model id, or "unknown"
}
```

There is no field that can carry a prompt, a file path, code, or tool arguments — the event constructor can only produce the keys above. This is enforced by a test that serializes events and rejects any content-bearing field name: [`test/ledger-schema.test.ts`](test/ledger-schema.test.ts). The session key is a one-way hash; nothing about your files or conversation is recoverable from the ledger.

The directory is configurable with `PI_WAITLAYER_DIR` (used by the tests).

## Lineage

Built by the author of WaitLayer, in the same spirit: measure attention with timing only, never by looking at content. WaitLayer instruments where a human's focus goes; pi-waitlayer instruments where a human's *waiting* goes — the flip side of the same idea. Both refuse to inspect what you're actually working on. More on the approach: [mikebatts.net/how-i-build](https://mikebatts.net/how-i-build).

## License

MIT — see [LICENSE](LICENSE).
