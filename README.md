# secondhand-bugs

**Test your n8n workflow or Make scenario against bugs other people already hit.**

Many automation failures are silent: every step is green and the data is wrong. Someone has often reported the same failure already. secondhand-bugs turns those public reports into tests for your own workflow. You need no programming to use it: export your workflow, run one command and read the report.

![A report that shows four silent failures in an n8n workflow](docs/report.png)

| | n8n | Make |
|---|---|---|
| What you give it | The workflow file (**⋯ → Download**) | The scenario file (**⋯ → Export blueprint**) |
| How it tests | Runs these steps in a real n8n on your computer | Follows Make's documented rules. Nothing runs in Make |
| What it tests today | HTTP Request, Remove Duplicates | HTTP |
| What you need | Node.js 24 and n8n | Node.js 24 |

## Try it

Install [Node.js 24](https://nodejs.org) or later. Then use git, or download the ZIP from the green **Code** button and open a terminal in its folder:

```sh
git clone https://github.com/AiAsistentArion/secondhand-bugs
cd secondhand-bugs
```

**Make** works right away, without a Make account:

```sh
node bin/secondhand-bugs.mjs examples/make-orders.json --html report.html
```

**n8n** must be installed first (`npm install -g n8n`, it can take several minutes):

```sh
node bin/secondhand-bugs.mjs examples/orders.json --html report.html
```

Open `report.html` in your browser. To test your own workflow, use your exported file instead of the example.

## What it found

We ran it on public workflows from GitHub on 26 December 2026. They came from a search, so they do not represent all users.

**n8n, 20 workflows.** With Retry On Fail, one failed item makes n8n send the whole batch again. It happened in n8n 2.50.20 on all 8 HTTP Request steps that use that setting (in 2 of the workflows). Exa found this failure on three forum and blog pages. Five searches of the n8n GitHub issues did not find a report of it.

**Make, 230 scenarios.** A service answers an HTTP module with an error, and Make counts it as success. The run stays green, and a Retry or Skip handler on that module never runs. Of the 143 scenarios that use HTTP modules, 57 have at least one module that hides an error this way. In 9 of them, that module also has an error route that would not run. The cause is one setting that is off: "Evaluate all states as errors" in older modules, "Return error if HTTP request fails" in newer ones. This was worked out from [Make's documentation](https://apps.make.com/http-legacy), not run in Make.

## How it works

1. It reads the exported workflow and lists the steps.
2. It picks the incidents that fit each step. With `--search`, it also asks [Exa](https://exa.ai) to find recent public reports about those steps.
3. Each incident becomes **two** tests: the data that caused the failure, and ordinary data that must work.
4. For n8n, both run in a temporary n8n against a stand-in API. For Make, both are worked out from the settings in the file and Make's documentation.
5. If the ordinary data fails too, the test proves nothing, and the report says so.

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

`--show-search` prints what would be sent, without sending it. Exa reads each page and proposes test data. It cannot propose code, web addresses or settings, and it does not decide whether your workflow has the failure. The test does. Pages that seem to show a key or a password are skipped. One run costs about $0.10 with the default of 6 searches.

## What leaves your computer

Without `--search`, nothing from your workflow. With it, only the names of built-in n8n steps, such as "HTTP Request", or of well-known Make apps. Addresses, keys, request bodies, step names and community node names are never sent, and none of them reaches the test workflow. Tests use an empty temporary n8n, not your n8n database.

## Limits

- It tests only the steps in the table above (HTTP Request from version 3). The report lists every step it did not test.
- For Make, it checks one failure, and the result is not confirmed in Make itself. It does not evaluate filters or formulas: if a later step reads the answer, the result is UNSURE.
- A test made from a web page can miss the point of that page. The report says so when such a test passes.
- It tests steps one at a time, not the whole workflow.
- Tested with n8n 2.50.20 on Linux and Windows. Other n8n versions and macOS are not tested yet.
- A clean report does not mean that a workflow is safe.

## Add an incident

Hit a silent failure? Add one file to [`incidents`](incidents), with a link to the public report, the data that fails and similar data that works. Do not include real customer data. Then run:

```sh
npm test
npm run test:live   # needs n8n
```

MIT licensed. Not affiliated with n8n or Make.
