# secondhand-bugs

**Test your n8n workflow or Make scenario against bugs other people already hit.**

Many workflow failures are silent: every step is green and the data is wrong. Someone has often reported the same failure already. secondhand-bugs turns those public reports into tests and runs them on the steps in your workflow, in a real n8n on your computer. For Make, which cannot run on your computer, it follows Make's documented rules instead.

![A report that shows four silent failures](docs/report.png)

## Try it

You need [Node.js 24](https://nodejs.org) or later and n8n (`npm install -g n8n`). Installing n8n can take several minutes.

```sh
git clone https://github.com/AiAsistentArion/secondhand-bugs
cd secondhand-bugs
node bin/secondhand-bugs.mjs examples/orders.json --html report.html
```

For your own workflow, open it in n8n, choose **⋯ → Download**, and use that file instead of `examples/orders.json`.

## Make scenarios

In Make, open the scenario, choose **⋯ → Export blueprint**, and use that file. You do not need n8n or a Make account key.

```sh
node bin/secondhand-bugs.mjs examples/make-orders.json
```

It checks one failure today: a service answers an **HTTP** module with an error, and Make counts it as success. The run stays green, and a Retry or Skip handler on that module never runs. It happens when "Evaluate all states as errors" (older module) or "Return error if HTTP request fails" (newer module) is off.

**These results are worked out from [Make's documentation](https://apps.make.com/http-legacy), not run in Make.** Every report says so. It does not evaluate filters or formulas: if a later step reads the answer, the result is UNSURE.

**What it found:** on 26 December 2026 we ran it on 230 different public scenarios from GitHub. 143 of them use HTTP modules. In 57 of those, at least one HTTP module hides an error answer. In 9, that module even has an error route that would not run. The scenarios came from a GitHub search, so they do not represent all Make users.

## How it works

1. It reads the exported workflow and lists the steps.
2. It picks the incidents that fit each step. With `--search`, it also asks [Exa](https://exa.ai) to find recent public reports about those steps.
3. Each incident becomes **two** tests: the data that caused the failure, and ordinary data that must work.
4. For n8n, both run in a temporary n8n against a stand-in API. If the ordinary data fails too, the test proves nothing, and the report says so.

Every finding links to the report it came from.

| Result | Meaning |
|---|---|
| WRONG, NO ERROR | The step reports success, but the result is wrong |
| STOPS | The step stops on data that should work |
| NOT REPRODUCED | The failure did not happen here |
| UNSURE | The ordinary data failed too, or the file does not show enough |

## Search for new incidents

```sh
export EXA_API_KEY=...        # PowerShell: $env:EXA_API_KEY = "..."
node bin/secondhand-bugs.mjs my-workflow.json --search
```

`--show-search` prints what would be sent, without sending it. Exa reads each page and proposes test data. It cannot propose code, web addresses or settings, and only a real n8n run decides whether the failure is real. Pages that seem to show a key or a password are skipped. One run costs about $0.10 with the default of 6 searches.

**What it found:** on 26 December 2026 we ran it on 20 public workflows. Exa turned three forum and blog pages into tests for the same failure: with Retry On Fail, one failed item makes n8n send the whole batch again. It happened in n8n 2.50.20 on all 8 HTTP Request steps that use that setting (in 2 of the workflows). Five searches of the n8n GitHub issues did not find a report of it.

## What leaves your computer

Without `--search`, nothing from your workflow. With it, only the names of built-in n8n steps, such as "HTTP Request", or of well-known Make apps. Addresses, keys, request bodies, step names and community node names are never sent, and none of them reaches the test workflow. Tests use an empty temporary n8n, not your n8n database.

## Limits

- It tests two kinds of n8n steps today, **HTTP Request** (version 3 and later) and **Remove Duplicates**, and one kind of Make step, **HTTP**. The report lists every step it did not test.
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

MIT licensed. Not affiliated with n8n or Make.
