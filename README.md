# Agent Trace Viewer

A React + TypeScript tool for reviewing LLM agent runs. Load traces of tool-using agents,
step through each run on a timeline with a latency waterfall, see automatic checks for the
ways agents typically go wrong, label each run pass or fail yourself, and measure how well
the checks agree with your judgement.

## Checks

| Rule | Severity | Catches |
|---|---|---|
| `repeated-call` | error at 3+ | The same tool called again with identical input (keys compared order-independently): the agent is looping |
| `false-success` | error | The final answer claims success although a tool error was never resolved |
| `unrecovered-error` / `tool-error` | error / warning | Tool errors, and whether a later call to the same tool succeeded |
| `invalid-input` | error | Tool input that breaks the tool's `input_schema` (required fields, types, enums, ranges, unknown fields) |
| `unknown-tool` | error | A call to a tool that is not defined |
| `unanswered-call` / `orphan-result` | error / warning | Calls and results that don't pair up by id |
| `no-final`, `empty-final`, `multiple-finals`, `steps-after-final` | error / warning | Runs that don't end in one clear answer |
| `step-budget` | warning | More tool calls than the budget (configurable) |
| `slow-step` | note | Tool steps slower than a threshold and 3x the run's median |

A run with any error fails the automatic check. The **Overview** tab compares that verdict
with your labels: agreement, a confusion matrix, the share of your fails the checks caught,
and links to every disagreement, so the rules can be tuned against human judgement.

## Trace formats

The loader auto-detects:

- **Native traces**: `{ "id", "task", "model?", "tools?", "steps": [...] }`, a list of them,
  `{ "traces": [...] }`, or JSONL. A step has `type` (`llm`, `tool_call`, `tool_result`,
  `final`), optional `startMs`/`durationMs`, `text`, `tool`, `callId`, `input`, `output`,
  `isError` and `tokens`.
- **Anthropic Messages API conversations**: the `messages` array an agent loop builds, with
  `tool_use` and `tool_result` blocks (optionally wrapped with `id`, `tools` and `model`).
  Tool definitions use the API's `input_schema` shape, so they can be pasted in as they are.

Six synthetic sample runs are built in, one per common failure plus a clean run and one
imported from the Messages format.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # Vitest: every check, schema validator, importers, agreement
npm run build
```

Labels are saved in the browser and exported as JSONL with the automatic verdict, score and
findings for each run.
