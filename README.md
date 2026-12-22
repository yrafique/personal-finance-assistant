<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img src="docs/assets/hero-light.svg" alt="Personal Finance Assistant: bank statements, checked to the cent on your own computer. A sample card statement adds up from its opening balance to its closing balance.">
  </picture>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-5e5ce6" alt="Licence: MIT"></a>
  <img src="https://img.shields.io/badge/python-3.12-5e5ce6" alt="Python 3.12">
  <img src="https://img.shields.io/badge/web-Next.js%2016-5e5ce6" alt="Web app: Next.js 16">
</p>

Personal Finance Assistant reads statements you download from your bank, puts every row in a local SQLite file, labels it, and shows where the money went. It can also fetch newer transactions from the bank itself. Where a statement prints balances, it checks that opening balance plus transactions equals closing balance, to the cent.

It exists because spending totals are easy to get wrong without noticing: a card payment counted twice, a loan counted again with every payment, a missing month. It counts each amount once and shows you what is missing.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/overview-dark.png">
  <img src="docs/assets/overview-light.png" alt="Overview screen: net, income and spending for June 2026, the next seven days, a monthly chart and the top spending categories.">
</picture>

*The real app on synthetic data. Every person, purchase and balance in this repository is invented. The loan and the bank connection were added on top of the sample files; the bank is a stand-in for Plaid.*

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
  <img src="docs/assets/architecture-light.svg" alt="Statement files and an optional bank sync feed one settling step, then a SQLite ledger. A categorizer labels rows. A local API serves the web app. Plaid, Claude and a Hugging Face model download are outside and off by default.">
</picture>

- **Import** gives each row an id made from its content, so importing the same files again adds nothing. If a file disappears, its rows are hidden, not deleted.
- **Settling** runs after every import, sync or correction. It hides a bank row that a statement also prints, and pairs the two halves of each move between your accounts. Those moves never count as spending or income.
- **Loans** are accounts too. What you borrowed for counts once, when you borrow. After that, only the interest in each payment is spending.
- **Categories** come from the first step that is sure: your correction, your rule, a built-in rule, then a merchant you have labelled before. Money sent to a person always waits for you. The app shows which step decided. Rows nobody is sure about wait in Review.
- **Alerts** cover likely duplicate charges, price rises on subscriptions, unusually large charges and category spikes.

## What you see

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/money-flow-dark.png">
  <img src="docs/assets/money-flow-light.png" alt="Money flow diagram: pay enters a chequing account, moves to cards and a loan, and ends in rent, groceries and other categories.">
</picture>

**Money flow.** Every transaction in the range sits on one band, so the bands add up to the month's totals. Select one to see the purchases behind it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/calendar-dark.png">
  <img src="docs/assets/calendar-light.png" alt="Calendar for July 2026 with pay, bills, a loan payment, card payments and statement dates, shaded by money going out.">
</picture>

**Calendar.** Pay, bills, loan and card payments, worked out from what already repeats. The list view projects your chequing balance and warns before it drops below zero.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/accounts-dark.png">
  <img src="docs/assets/accounts-light.png" alt="Accounts screen: three cards, two bank accounts, a loan, and a connected bank with a Sync now button.">
</picture>

**Accounts.** Balances and how old they are, connected banks, and a check of each statement to the cent. Two of the four exports print no balances, so the app says "Not checked" for them.

There are also screens for spending, transactions, review, recurring costs, loans, questions (Ask) and a monthly report. All of it works on a phone-sized screen.

<p align="center"><img src="docs/assets/overview-mobile.png" width="260" alt="The overview on a phone: net, income and spending for June 2026."></p>

## Try it with sample data

You need Python 3.12 and Node 20.9 or newer.

```bash
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

export LEDGER_STATEMENTS_DIR=sample/Statements LEDGER_DB=sample/ledger.db LEDGER_TODAY=2026-07-02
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

## Use your own statements

Put the files here, named by period, for example `2026-01-01_to_2026-01-31.csv`. Then run the same commands without the `LEDGER_*` and `NEXT_PUBLIC_*` settings. `Statements/`, `.ledger/` and common statement and database file types are in `.gitignore`.

| Folder | File | Checked against |
|---|---|---|
| `Statements/Scotiabank/chequing/` | CSV or XLSX export | the running balance |
| `Statements/MBNA/card/` | PDF statement | printed totals and balances |
| `Statements/Amex/card/` | CSV or XLSX export | nothing, the export has no totals |
| `Statements/RBC/card/` | CSV export | nothing, the export has no totals |

These four are the only sources. This version was tested on synthetic files that follow each layout as the parser expects it, not on real statements. The XLSX path was tested with the same tables saved as XLSX. Banks change their exports, so check the first import against your statement.

## Connect a bank (optional)

Bank sync uses [Plaid](https://plaid.com) and is off until you set your own keys. Copy [.env.example](.env.example) to `.env`, fill in the first three `PLAID_` values, load it as its first line shows, restart the engine, then open Accounts and choose **Connect a bank**.

- **You start each sync.** Plaid normally announces new data by calling a public server. This app has none, so nothing updates until you press Sync now.
- **Statements win.** A synced row is hidden once a statement prints the same one, in whichever order they arrive. Pending rows are replaced when they post.
- **Your access token** is encrypted in a file only you can read, with a key you keep in `.env`. Tokens and keys never go in the ledger, the logs or the browser.
- **Bank sign-in pages.** Many Canadian banks send you to their own site. For those, set `PLAID_REDIRECT_URI` and register the same address with Plaid. Open the app at that same address before you connect. Production needs HTTPS, which this repository does not set up.

I tested this against a stand-in that answers like Plaid ([tests/fake_plaid.py](tests/fake_plaid.py)), not against Plaid's sandbox or a real bank.

## What can leave your computer

By default, nothing. I ran the import, categorizer, API and production web app with outside connections blocked by the operating system, and they worked. Four things can use the network, and you choose each one:

| What | When | What is sent |
|---|---|---|
| Plaid | only with your Plaid keys set, when you connect, sync or disconnect a bank | your bank sign-in, in Plaid's window (a script from `cdn.plaid.com`). Plaid then holds and sends your transactions and balances |
| Claude | only with `LEDGER_ENABLE_CLAUDE=1` and an API key or a signed-in Claude Code | descriptions, amounts, dates and categories, after redaction |
| Hugging Face | only with `LEDGER_ALLOW_MODEL_DOWNLOAD=1` and the local models installed | a model download request |
| npm and PyPI | when you install packages. `npm run dev` can also ask npm for the latest Next.js version | package requests |

Redaction removes account ids, long numbers, emails, phone numbers, addresses, e-transfer names and any names you list. It works by patterns, so it can miss a name in an unusual place. If that matters to you, leave Claude off. Ask needs Claude; everything else works without it.

Statements, categories you pick and the ledger are never sent to Plaid.

The API has no login. It listens on `127.0.0.1` only and refuses other host names, but any program running as you can read it. The ledger file is not encrypted, so use disk encryption.

## Settings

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

## Decisions and limits

- **Whole cents, never floats.** Amounts become integers once, at import.
- **Rules before models.** On the sample, rules label 321 of 339 rows and the other 18 wait for a person. The sample's merchants were picked by the author, so expect more rows in Review on real data.
- **Ask can only read.** Claude writes one SELECT at a time. It runs on a read-only connection with account ids and bank connections hidden, and a time limit. This was tested with a stand-in for Claude, not with live calls.
- **Canadian dollars only.** Synced rows in another currency are counted and skipped. One account per statement source.
- **Loan interest** is estimated as one month's interest per payment, so weekly or irregular payments will be slightly off.
- **The calendar guesses.** It repeats what your ledger already shows, and assumes each card is paid in full. Everyday spending from chequing is not in the projection.
- **Your own rules** live in the `rules` table. There is no screen for editing them yet.

This is a hobby project, not financial advice. It is not affiliated with or endorsed by any bank or company named here, Plaid included.

## Tests

```bash
pip install -r requirements-dev.txt && python -m pytest        # 116 tests
cd web && npx playwright install chromium && npm test          # 11 browser tests on a real engine
```

If `python3` is not the environment with the packages, run `PYTHON=/path/to/python npm test`.

## Layout

```
engine/ingest/     parsers, transfer pairing, import
engine/plaid/      optional bank sync
engine/ledger/     schema, settling, loans, money flow, reconciliation
engine/intel/      categorizer, alerts, recurring, report, Ask, redaction
engine/upcoming.py calendar and balance projection
engine/api/        HTTP API
engine/sample.py   synthetic statement generator
web/               Next.js app
tests/             engine tests
```

## Licence

[MIT](LICENSE). The app uses FastAPI, pandas, pdfplumber, Next.js, Recharts, Motion, SWR, react-plaid-link and Lucide icons under their own licences.
