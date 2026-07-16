# pi-waitlayer

A local-only attention ledger for the [Pi](https://github.com/earendil-works/pi) coding agent. It answers one question: what do your agent's waits actually cost you? Time is measured in wall-clock milliseconds, split into thinking vs. tool time, and kept entirely on your machine.

## Install

pi-waitlayer ships as TypeScript source. Pi loads `.ts` extensions directly via jiti, so there is no build step.

Load it for a single run:

```sh
pi -e ./src/index.ts
```

Or install it for every session:

```sh
mkdir -p ~/.pi/agent/extensions/waitlayer
cp src/*.ts ~/.pi/agent/extensions/waitlayer/
```

It has no runtime dependencies — only Node built-ins (`fs`, `path`, `os`, `crypto`). The `@earendil-works/*` packages are dev-only: type declarations and a test-time copy of Pi. Nothing is imported at runtime except type-only declarations, which erase to nothing.

## The footer

Once the agent has been busy for more than two seconds, one status line appears in the footer and updates about once a second; its glyph animates as it waits.

Live capture (Pi 0.80.7, real model call):

```
◑ waiting 4s · today 5s
● waiting 6s · today 7s
◕ waiting 9s · today 10s
```

It clears when the agent settles, with a short hysteresis so brief think↔tool transitions don't make it flicker. In non-TUI modes (`print`, `rpc`, `json`) it stays silent.

## The `/wait` report

Run `/wait` to render a report as a session entry — it does not enter the model's context.

Live capture:

```
WaitLayer — attention ledger

This session
  total wait      3s  (25% of wall-clock)
  longest wait    3s
  think / tool    3s / 0s
  waits           1

Today
  total wait      1m 58s
  think / tool    1m 58s / 0s

All time
  total wait      1m 58s
  think / tool    1m 58s / 0s

By model (top 3)
  moonshotai/kimi-k2.6 1m 58s
```

Run it mid-task and the session section gains an `in progress · Xs` row for the wait still in flight. `/wait export` writes the same numbers as JSON to `~/.pi/waitlayer/export-<date>.json`.

These figures are from a short validation session; the raw tmux captures are in [`docs/captures/`](docs/captures/).

## Privacy

No network. No telemetry. Privacy here is structural, not a promise.

The ledger at `~/.pi/waitlayer/ledger.jsonl` is append-only JSONL, and every line has exactly these keys and nothing else:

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

No field can carry a prompt, a path, code, or tool arguments — the event constructor can only produce the keys above. A test serializes events and rejects any content-bearing field name: [`test/ledger-schema.test.ts`](test/ledger-schema.test.ts). The session key is a one-way hash; nothing about your files or conversation is recoverable from the ledger. The directory is configurable with `PI_WAITLAYER_DIR`.

## FAQ

**Does it phone home?** No. There is no network code at all. Grep the source for `fetch`, `http`, or a socket and you will find nothing; the only imports are Node built-ins for the local filesystem.

**Where is my data?** On your machine, at `~/.pi/waitlayer/ledger.jsonl` (override with `PI_WAITLAYER_DIR`). Delete the file and the history is gone. Nothing is written anywhere else.

**Why does this exist?** It is a WaitLayer in miniature — measure attention by timing alone, never by inspecting content. WaitLayer instruments where a person's focus goes; pi-waitlayer instruments where their waiting goes.

## Lineage

Built by the author of WaitLayer, in the same spirit: timing-only measurement that refuses to look at what you are working on. More on the approach: [mikebatts.net/how-i-build](https://mikebatts.net/how-i-build).

## License

MIT — see [LICENSE](LICENSE).
