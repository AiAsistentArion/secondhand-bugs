# secondhand-bugs

**Test your n8n workflow against bugs other people already hit.**

Many workflow failures are silent: every step is green and the data is wrong. Someone has often reported the same failure already. secondhand-bugs turns those public reports into tests and runs them on the steps in your workflow, in a real n8n on your computer.

![A report that shows four silent failures](docs/report.png)

## Try it

You need [Node.js 24](https://nodejs.org) or later and n8n (`npm install -g n8n`). Installing n8n can take several minutes.

```sh
git clone https://github.com/AiAsistentArion/secondhand-bugs
cd secondhand-bugs
node bin/secondhand-bugs.mjs examples/orders.json --html report.html
```

For your own workflow, open it in n8n, choose **⋯ → Download**, and use that file instead of `examples/orders.json`.

## How it works

1. It reads the exported workflow and lists the steps.
2. It picks the incidents that fit each step. With `--search`, it also asks [Exa](https://exa.ai) to find recent public reports about those steps.
3. Each incident becomes **two** tests: the data that caused the failure, and ordinary data that must work.
4. Both run in a temporary n8n against a stand-in API. If the ordinary data fails too, the test proves nothing, and the report says so.

Every finding links to the report it came from.

| Result | Meaning |
|---|---|
| WRONG, NO ERROR | n8n reported success, but the data was wrong |
| STOPS | n8n stopped on data that should work |
| NOT REPRODUCED | The failure did not happen in your n8n version |
| UNSURE | The ordinary data failed too |

## Search for new incidents

```sh
export EXA_API_KEY=...        # PowerShell: $env:EXA_API_KEY = "..."
node bin/secondhand-bugs.mjs my-workflow.json --search
```

`--show-search` prints what would be sent, without sending it. Exa reads each page and proposes test data. It cannot propose code, web addresses or settings, and only a real n8n run decides whether the failure is real. Pages that seem to show a key or a password are skipped. One run costs about $0.10 with the default of 6 searches.

**What it found:** on 26 December 2026 we ran it on 20 public workflows. Exa turned three forum and blog pages into tests for the same failure: with Retry On Fail, one failed item makes n8n send the whole batch again. It happened in n8n 2.50.20 on all 8 HTTP Request steps that use that setting (in 2 of the workflows). Five searches of the n8n GitHub issues did not find a report of it.

## What leaves your computer

Without `--search`, nothing from your workflow. With it, only the names of built-in n8n steps, such as "HTTP Request". Addresses, keys, request bodies, step names and community node names are never sent, and none of them reaches the test workflow. Tests use an empty temporary n8n, not your n8n database.

## Limits

- It tests two kinds of steps today: **HTTP Request** (version 3 and later) and **Remove Duplicates**. The report lists every step it did not test.
- A test made from a web page can miss the point of that page. The report says so when such a test passes.
- It tests steps one at a time, not the whole workflow.
- Tested with n8n 2.50.20 on Linux and Windows. Other n8n versions and macOS are not tested yet.
- A clean report does not mean that a workflow is safe.

## Add an incident

Hit a silent failure? Add one file to [`incidents`](incidents), with a link to the public report, the data that fails and similar data that works. Do not include real customer data. Then run:

```sh
npm test
npm run test:live
```

MIT licensed. Not affiliated with n8n.
