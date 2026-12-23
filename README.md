<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/hero-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/assets/hero-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" width="100%" alt="Personal Finance Assistant. A sample card statement for May 2026: each printed purchase flows out of the page into its category, Shopping 96.57, Home 144.76, Clothing 42.79 and Fitness 54.00. The statement says 338.12, the ledger adds up to 338.12, the difference is 0.00.">
</picture>
</p>

**Personal Finance Assistant turns Canadian bank statements into one private ledger on your own computer, and checks the totals against the balances your bank printed, to the cent.**

<p>
  <a href="#see-it">See it</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#the-path-of-one-statement">Path of a statement</a> &nbsp;·&nbsp;
  <a href="#under-the-hood">Under the hood</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick start</a>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-4f4dd0" alt="Licence: MIT"></a>
  <img src="https://img.shields.io/badge/engine-Python%203.12-4f4dd0" alt="Engine: Python 3.12">
  <img src="https://img.shields.io/badge/web-Next.js%2016-4f4dd0" alt="Web app: Next.js 16">
</p>

Spending totals are easy to get wrong without noticing: a card payment counted twice, a loan counted again with every payment, a month that never got imported. This app counts each amount once, and where a statement prints balances it checks that opening balance plus transactions equals closing balance.

## See it

*The real app, running on the sample data in this repository. Every person, purchase, account and balance is invented. The loan and the connected bank were added on top of the sample files, and the bank is a stand-in for Plaid.*

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/money-flow-dark.webp">
  <img src="docs/assets/money-flow-light.webp" width="100%" alt="Money flow, January to June 2026, sample data: payroll of $25,601 enters a chequing account, passes through three cards and a loan, and ends in rent, shopping, groceries and more than twenty other places.">
</picture>
</p>

**Money flow.** Width is money. Every transaction in the range sits on exactly one band, so the picture can be checked against the ledger. Select a band to open the purchases behind it.

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/overview-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/overview-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/overview-dark.webp">
  <img src="docs/assets/overview-light.webp" width="100%" alt="Overview for June 2026, sample data: net $299.77, income $4,267.92, spent $3,968.15, the next seven days, twelve months of income and spending, and the top categories.">
</picture>
</p>

**Overview.** The last full month, what is due in the next seven days, and where the money went.

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/calendar-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/calendar-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/calendar-dark.webp">
  <img src="docs/assets/calendar-light.webp" width="100%" alt="Calendar for July 2026, sample data: pay, bills, subscriptions, a loan payment and card payments, each day shaded by the money going out.">
</picture>
</p>

**Calendar.** Pay, bills, loan and card payments, worked out from what already repeats. The list view projects your chequing balance and warns before it drops below zero.

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/accounts-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/accounts-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/accounts-dark.webp">
  <img src="docs/assets/accounts-light.webp" width="100%" alt="Accounts, sample data: three credit cards, two bank accounts and a loan, each with its balance and how old that balance is.">
</picture>
</p>

**Accounts.** Balances and how old they are. Two of the four exports print no balances, so those cards show a dash, not a guess.

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/spending-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/spending-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/phones-dark.webp">
  <img src="docs/assets/phones-light.webp" width="100%" alt="The overview, spending and calendar screens at phone size, sample data.">
</picture>
</p>

**On a phone-sized screen.** The same screens, laid out again for 390 pixels. The money flow keeps its width there and scrolls sideways. There are eleven screens in all: also transactions, review, recurring costs, loans, questions (Ask) and a monthly report.

## Architecture

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/architecture-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/assets/architecture-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
  <img src="docs/assets/architecture-light.svg" width="100%" alt="Architecture. On your computer: the Next.js web app on port 3000 forwards /api requests to a FastAPI engine on port 8600. The engine packages ingest, ledger, plaid and intel work on one SQLite file. Statement files enter through ingest. Outside and off by default: Plaid, Claude and Hugging Face.">
</picture>
</p>

Two local processes and one file. Unless you connect a bank, the browser only talks to the web app, which forwards `/api/*` to the engine ([next.config.ts](web/next.config.ts)). Plaid is optional: without your own keys, that package does nothing. Statements win over the bank feed, in whichever order they arrive.

## The path of one statement

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/import-path-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/assets/import-path-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/import-path-dark.svg">
  <img src="docs/assets/import-path-light.svg" width="100%" alt="Flow chart of one PDF statement: extract the text, find the period, read lines and printed totals, compare them, convert to whole cents, write in one transaction, then check opening plus rows against closing. Failure exits: failed, mismatch, refused, rolled back, differs.">
</picture>
</p>

I ran the exits on altered copies of the sample's May statement:

| What I changed | What the importer said | Rows in the ledger |
|---|---|---|
| Nothing | Exact, difference 0.00 | 6 |
| Removed the 144.76 hardware purchase | Mismatch, and the statement **differs by exactly 144.76** | 5 |
| Removed the statement period | Failed: no statement period | 0 |
| Replaced the PDF with plain text | Failed: parse error | 0 |
| Emptied the folder afterwards | Refused: the 6 rows already there stay visible | 6 |

A statement that does not add up is marked, not thrown away: you see which one, and by how much. A file with no balances at all reads "Not checked".

## Under the hood

### The check, to the cent

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/statement-check-dark.webp">
  <img src="docs/assets/statement-check-light.webp" width="100%" alt="The statement check, sample data: 12 exact, 0 differ, 12 cannot be checked. Each row shows opening balance, transactions, closing balance and the result.">
</picture>
</p>

*Sample data. Scotiabank and MBNA statements print balances, so all 12 are checked. The Amex and RBC exports do not, and the app says so.*

There are two independent checks. The parser compares the rows it read with the totals the file prints ([`recon_status`](engine/ingest/parsers.py)). Then, after everything is stored, SQL adds up the ledger rows and compares them with the printed balances ([`reconciliation`](engine/ledger/queries.py)):

```python
diff = None if opening is None or closing is None else sign * opening + total - sign * closing
...
"status": "no_balance" if diff is None else "exact" if diff == 0 else "break",
```

`diff == 0` is safe because these are integers. Parsers briefly hold two-decimal numbers; [`to_cents`](engine/money.py) turns each one into whole cents once, through `Decimal`, before it is stored. The schema enforces it: `CHECK (typeof(amount_cents) = 'integer')`.

### Each amount counts once

- **Same file twice.** A row's id is a SHA-256 of account, date, cents, description and a counter, so importing again adds nothing.
- **Three equal coffees in one day** stay three. When exports overlap, the app keeps the most copies seen in any single file ([`dedup_overlapping`](engine/ingest/parsers.py)).
- **Statement and bank feed.** Same account, same amount, at most five days apart: the feed's row is hidden and your corrections move to the statement's row ([`settle.py`](engine/ledger/settle.py)).
- **Card payments and transfers.** When both halves are in the ledger they are paired, and neither is spending or income.
- **Loans.** What you borrowed for counts when you borrow. After that, only the interest in each payment does.

Imported rows are never deleted. A row whose file has gone is hidden, so a correction you made to it survives.

<details>
<summary><b>Four parsers, one sign</b></summary>

<br>

Every bank prints signs its own way. Each parser turns them round at the door, so everything after it can rely on one rule: negative is money out.

| Folder | File | Read with | Checked against |
|---|---|---|---|
| `Statements/Scotiabank/chequing/` | CSV or XLSX export | pandas, openpyxl | the running balance, row by row |
| `Statements/MBNA/card/` | PDF statement | pdfplumber and regular expressions | printed totals and balances |
| `Statements/Amex/card/` | CSV or XLSX export | pandas, openpyxl | nothing, the export has no totals |
| `Statements/RBC/card/` | CSV export | pandas | nothing, the export has no totals |

Text taken from a PDF loses most of its spaces, so the patterns allow for that:

```python
_MBNA_PERIOD = re.compile(r"StatementPeriod:\s*(\d{2})/(\d{2})/(\d{2})\s*to\s*(\d{2})/(\d{2})/(\d{2})")
```

</details>

<details>
<summary><b>Every library, and why it is there</b></summary>

<br>

| Library | Job here | Why this one |
|---|---|---|
| SQLite (standard library) | the ledger | one file you can back up or delete, real transactions, no server. WAL mode lets the app read during an import |
| pandas, openpyxl | CSV and XLSX exports | CSV cells come in as text, so nothing guesses at a number before the parser does |
| pdfplumber | PDF statements | keeps text line by line, which is how a statement is laid out |
| FastAPI, uvicorn | the local API | typed input checks through Pydantic, and a request can be refused before it reaches SQL |
| httpx | calls to Plaid | its replaceable transport lets the tests answer as Plaid without a network |
| cryptography (Fernet) | bank tokens on disk | authenticated encryption, with the key kept out of the database |
| NumPy | merchant similarity | only used when the optional local model is installed |
| Next.js, React | the web app | one folder per screen, and its rewrites give the browser a single address to talk to |
| SWR | data on screen | one cache, so a corrected category refreshes everywhere it appears |
| Motion | springs and sheets | animation can be interrupted, and reduced motion is respected |
| Recharts | the monthly chart | axes, scales and tooltips without writing them |
| Lucide, react-markdown | icons, the report and Ask answers | one icon family, and the report stays plain Markdown you can copy or download |

The Sankey is not a library. [`Sankey.tsx`](web/components/Sankey.tsx) lays out the columns and bands itself, in plain SVG, and every node is a button you can reach from the keyboard.

</details>

<details>
<summary><b>How a row gets its category</b></summary>

<br>

The first confident answer wins, and the row remembers who gave it: your correction, your rule, a built-in rule, a merchant you have labelled before, then the optional local models, then Claude if you turned it on ([`categorize.py`](engine/intel/categorize.py)). Money sent to a person always waits for you. Rows nobody is sure about wait in Review.

A model can never turn a transfer into spending: a category that does not fit the kind of movement is refused.

Alerts cover likely duplicate charges, price rises on subscriptions, unusually large charges and category spikes.

</details>

### What can leave your computer

By default, nothing. I ran the import, categorizer, API and production web app with outside connections blocked by the operating system, and they worked. Four things can use the network, and you choose each one:

<details>
<summary><b>The four switches, and what each one sends</b></summary>

<br>

| What | When | What is sent |
|---|---|---|
| Plaid | only with your Plaid keys set, when you connect, sync or disconnect a bank | your bank sign-in, in Plaid's window (a script from `cdn.plaid.com`). Plaid then holds and sends your transactions and balances |
| Claude | only with `LEDGER_ENABLE_CLAUDE=1` and an API key or a signed-in Claude Code | descriptions, amounts, dates and categories, after redaction |
| Hugging Face | only with `LEDGER_ALLOW_MODEL_DOWNLOAD=1` and the local models installed | a model download request |
| npm and PyPI | when you install packages. `npm run dev` can also ask npm for the latest Next.js version | package requests |

Redaction removes account ids, long numbers, emails, phone numbers, addresses, e-transfer names and any names you list. It works by patterns, so it can miss a name in an unusual place. If that matters to you, leave Claude off. Ask needs Claude; everything else works without it.

Statements, categories you pick and the ledger are never sent to Plaid.

The API has no login. It listens on `127.0.0.1` only and refuses other host names, but any program running as you can read it. The ledger file is not encrypted, so use disk encryption.

If you ask questions with Claude, it writes one `SELECT` at a time. The query runs on a read-only connection, behind an SQLite authorizer that hides account ids and bank connections, with a 500-row cap and a five-second limit ([`ask.py`](engine/intel/ask.py)).

</details>

## Quick start

You need Python 3.12 and Node 20.9 or newer. This runs the app on the sample data.

```bash
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

export LEDGER_STATEMENTS_DIR=sample/Statements
export LEDGER_DB=sample/ledger.db LEDGER_TODAY=2026-07-02
python -m engine.sample              # writes 24 synthetic statement files
python -m engine.ingest
python -m engine.intel.categorize
python -m engine.api                 # http://127.0.0.1:8600
```

In a second terminal:

```bash
cd web && npm ci
NEXT_PUBLIC_TODAY=2026-07-02 NEXT_PUBLIC_SAMPLE=1 npm run build
npm start                            # http://127.0.0.1:3000
```

**Your own statements:** put them in the folders listed under [Four parsers, one sign](#under-the-hood), named by period, for example `2026-01-01_to_2026-01-31.csv`. Then run the same commands without the `LEDGER_*` and `NEXT_PUBLIC_*` settings. `Statements/`, `.ledger/` and common statement and database file types are in `.gitignore`.

<details>
<summary><b>Connect a bank (optional)</b></summary>

<br>

Bank sync uses [Plaid](https://plaid.com) and is off until you set your own keys. Copy [.env.example](.env.example) to `.env`, fill in the first three `PLAID_` values, load it as its first line shows, restart the engine, then open Accounts and choose **Connect a bank**.

- **You start each sync.** Plaid normally announces new data by calling a public server. This app has none, so nothing updates until you press Sync now.
- **Statements win.** A synced row is hidden once a statement prints the same one, in whichever order they arrive. Pending rows are replaced when they post.
- **Your access token** is encrypted in a file only you can read, with a key you keep in `.env`. Tokens and keys never go in the ledger, the logs or the browser.
- **Bank sign-in pages.** Many Canadian banks send you to their own site. For those, set `PLAID_REDIRECT_URI` and register the same address with Plaid. Open the app at that same address before you connect. Production needs HTTPS, which this repository does not set up.

I tested this against a stand-in that answers like Plaid ([tests/fake_plaid.py](tests/fake_plaid.py)), not against Plaid's sandbox or a real bank.

</details>

<details>
<summary><b>Settings</b></summary>

<br>

| Variable | Default | Meaning |
|---|---|---|
| `LEDGER_STATEMENTS_DIR` | `Statements` | where statement files are |
| `LEDGER_DB` | `.ledger/ledger.db` | the ledger file |
| `LEDGER_OWNER_NAMES` | none | your names, comma separated: marks transfers to yourself and is always redacted |
| `LEDGER_REDACT_TERMS` | none | more words to redact |
| `LEDGER_ENABLE_CLAUDE` | off | allow Claude |
| `LEDGER_DISABLE_LOCAL_MODELS` | off | skip the local models even when installed |
| `LEDGER_ALLOW_MODEL_DOWNLOAD` | off | let the local models download on first use |
| `LEDGER_TODAY` | today | pin the date, for sample data |
| `PLAID_CLIENT_ID`, `PLAID_SECRET` | none | your Plaid keys |
| `PLAID_TOKEN_KEY` | none | encrypts saved bank access |
| `PLAID_ENV` | `sandbox` | `sandbox` or `production` |
| `PLAID_REDIRECT_URI` | none | where a bank's sign-in page returns to |

Local models are optional and need Apple Silicon: `pip install -r requirements-local-models.txt`. For Claude: `pip install -r requirements-claude.txt`. See [.env.example](.env.example).

</details>

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest                     # 116 passed

cd web && npx playwright install chromium
npm test                             # 11 passed, on a real engine
```

The engine tests start from the rows the sample generator invented and check that each one reaches the ledger once. One test replaces the network with a function that fails, to show that nothing connects by default. The browser tests compare what is on screen with the engine's own totals.

If `python3` is not the environment with the packages, run `PYTHON=/path/to/python npm test`.

## Decisions and limits

- **Tested on synthetic files, not real statements.** They follow each layout as the parser expects it. Banks change their exports, so check your first import against the statement. The XLSX path was tested with the same tables saved as XLSX.
- **A file that fails to parse is easy to miss.** The import summary counts it and the API names it, but the web app at most shows its month as missing.
- **Rules before models.** On the sample, rules label 321 of 339 rows and the other 18 wait for a person. I picked the sample's merchants, so expect more rows in Review on real data.
- **Bank sync was tested against a stand-in** ([tests/fake_plaid.py](tests/fake_plaid.py)), not Plaid's sandbox or a real bank. Ask was tested with a stand-in for Claude.
- **Canadian dollars only.** Synced rows in another currency are counted and skipped. One account per statement source.
- **Loan interest** is estimated as one month's interest per payment, so weekly or irregular payments will be slightly off.
- **The calendar guesses.** It repeats what your ledger already shows, and assumes each card is paid in full. Everyday spending from chequing is not in the projection.
- **Your own rules** live in the `rules` table. There is no screen for editing them yet.

This is a hobby project, not financial advice. It is not affiliated with or endorsed by any bank or company named here, Plaid included.

## Layout

```
engine/ingest/     parsers, transfer pairing, import
engine/ledger/     schema, settling, loans, money flow, reconciliation
engine/intel/      categorizer, alerts, recurring, report, Ask, redaction
engine/plaid/      optional bank sync
engine/upcoming.py calendar and balance projection
engine/api/        HTTP API
engine/sample.py   synthetic statement generator
web/               Next.js app
tests/             engine tests
docs/assets/       pictures, and the two scripts that make them
```

## Licence

[MIT](LICENSE). The app uses FastAPI, pandas, pdfplumber, Next.js, Recharts, Motion, SWR, react-plaid-link and Lucide icons under their own licences.
