-- Money is INTEGER cents everywhere; negative = money out.
CREATE TABLE IF NOT EXISTS accounts (
    id                 TEXT PRIMARY KEY,
    institution        TEXT NOT NULL,
    name               TEXT NOT NULL,
    type               TEXT NOT NULL,                  -- depository | credit | loan
    currency           TEXT NOT NULL DEFAULT 'CAD',
    credit_limit_cents INTEGER                         -- NULL = not printed on the statement
);

CREATE TABLE IF NOT EXISTS import_batches (
    id           TEXT PRIMARY KEY,
    started_at   TEXT NOT NULL,
    finished_at  TEXT,
    rows_in      INTEGER NOT NULL DEFAULT 0,           -- rows produced by the parsers this run
    rows_new     INTEGER NOT NULL DEFAULT 0,
    rows_updated INTEGER NOT NULL DEFAULT 0,
    rows_stale   INTEGER NOT NULL DEFAULT 0,           -- rows no file produces any more (hidden, not deleted)
    status       TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error')),
    error        TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
    id              TEXT PRIMARY KEY,                  -- deterministic hash: re-import is idempotent
    account_id      TEXT NOT NULL REFERENCES accounts(id),
    posted_date     TEXT NOT NULL CHECK (posted_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
    amount_cents    INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer'),
    currency        TEXT NOT NULL DEFAULT 'CAD',
    description_raw TEXT NOT NULL,
    category        TEXT,                              -- effective category (correction > current categorization)
    flow            TEXT NOT NULL CHECK (flow IN ('spend', 'income', 'refund', 'card_payment', 'own_transfer',
                        'investment_transfer', 'retirement_withdrawal', 'loan_proceeds')),
    source          TEXT NOT NULL DEFAULT 'statement' CHECK (source IN ('statement', 'bank', 'loan')),
    source_ref      TEXT NOT NULL,                     -- <file>#<row>, plaid:<item>#<transaction> or loan:<id>
    bank_category   TEXT,                              -- what the bank feed calls the row; a hint for the flow only
    is_pending      INTEGER NOT NULL DEFAULT 0 CHECK (is_pending IN (0, 1)),
    pair_id         TEXT,                              -- the other half of a move between the owner's accounts
    duplicate_of    TEXT,                              -- the statement row this bank-feed row repeats (then hidden)
    removed_at      TEXT,                              -- the bank withdrew this feed row (then hidden)
    import_batch_id TEXT REFERENCES import_batches(id),
    is_stale        INTEGER NOT NULL DEFAULT 0 CHECK (is_stale IN (0, 1)),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at      TEXT
);
CREATE INDEX IF NOT EXISTS ix_txn_date ON transactions(posted_date);
CREATE INDEX IF NOT EXISTS ix_txn_account_date ON transactions(account_id, posted_date);
CREATE INDEX IF NOT EXISTS ix_txn_category ON transactions(category);

CREATE TABLE IF NOT EXISTS categorizations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    txn_id     TEXT NOT NULL REFERENCES transactions(id),
    category   TEXT,
    method     TEXT NOT NULL CHECK (method IN ('correction', 'rule', 'alias', 'embedding', 'local_llm', 'claude',
                   'manual')),
    confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    model      TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cat_one_current ON categorizations(txn_id) WHERE is_current = 1;

CREATE TABLE IF NOT EXISTS corrections (
    txn_id     TEXT PRIMARY KEY REFERENCES transactions(id),
    category   TEXT,
    flow       TEXT CHECK (flow IS NULL OR flow IN ('spend', 'income', 'refund', 'card_payment', 'own_transfer',
                   'investment_transfer', 'retirement_withdrawal', 'loan_proceeds')),
    note       TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Inserting a current categorization demotes the previous current one...
CREATE TRIGGER IF NOT EXISTS trg_cat_demote BEFORE INSERT ON categorizations WHEN NEW.is_current = 1
BEGIN
    UPDATE categorizations SET is_current = 0 WHERE txn_id = NEW.txn_id AND is_current = 1;
END;

-- ...and becomes the transaction's effective category, unless the owner corrected the category.
CREATE TRIGGER IF NOT EXISTS trg_cat_apply AFTER INSERT ON categorizations WHEN NEW.is_current = 1
BEGIN
    UPDATE transactions
       SET category = NEW.category, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = NEW.txn_id
       AND (NEW.method IN ('manual', 'correction')
            OR NOT EXISTS (SELECT 1 FROM corrections c WHERE c.txn_id = NEW.txn_id AND c.category IS NOT NULL));
END;

-- The owner's own rules and merchant names; both are empty until the owner adds rows.
CREATE TABLE IF NOT EXISTS rules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    pattern    TEXT NOT NULL,
    match_type TEXT NOT NULL DEFAULT 'contains' CHECK (match_type IN ('contains', 'prefix', 'exact', 'regex')),
    category   TEXT,
    flow       TEXT,
    priority   INTEGER NOT NULL DEFAULT 100
);
CREATE TABLE IF NOT EXISTS merchant_aliases (
    raw_pattern TEXT PRIMARY KEY,
    merchant    TEXT NOT NULL
);

-- A loan is an account of its own. engine/ledger/loans.py derives its rows from this table and the payments found.
CREATE TABLE IF NOT EXISTS loans (
    id                TEXT PRIMARY KEY REFERENCES accounts(id),
    opened_on         TEXT NOT NULL,
    opening_cents     INTEGER NOT NULL CHECK (opening_cents > 0),
    apr               REAL NOT NULL CHECK (apr >= 0 AND apr < 100),   -- percent a year
    payment_cents     INTEGER NOT NULL CHECK (payment_cents > 0),
    match_text        TEXT NOT NULL,                   -- words the payments carry on the bank statement
    purchase_category TEXT                             -- set when the lender paid a shop directly
);

-- Bank feed (Plaid). No key and no access token is ever stored in this database.
CREATE TABLE IF NOT EXISTS plaid_items (
    item_id        TEXT PRIMARY KEY,
    environment    TEXT NOT NULL,
    institution_id TEXT,
    institution    TEXT NOT NULL,
    cursor         TEXT,
    status         TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'login_required', 'error')),
    error          TEXT,
    history        TEXT,                               -- how much of the history Plaid has fetched so far
    data_as_of     TEXT,                               -- Plaid's own last successful read of the bank
    last_synced_at TEXT,
    created_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plaid_accounts (
    account_id        TEXT PRIMARY KEY,
    item_id           TEXT NOT NULL REFERENCES plaid_items(item_id) ON DELETE CASCADE,
    ledger_account_id TEXT REFERENCES accounts(id),
    ignored           INTEGER NOT NULL DEFAULT 0 CHECK (ignored IN (0, 1)),
    name              TEXT NOT NULL,
    mask              TEXT,
    type              TEXT NOT NULL,
    subtype           TEXT
);
CREATE TABLE IF NOT EXISTS bank_balances (
    account_id    TEXT PRIMARY KEY REFERENCES accounts(id),
    balance_cents INTEGER NOT NULL,                    -- as the bank states it: for a card, the amount owed
    fetched_at    TEXT NOT NULL,
    as_of         TEXT NOT NULL
);

-- Balances are stored as printed: for a card that is the amount owed.
CREATE TABLE IF NOT EXISTS statement_coverage (
    account_id             TEXT NOT NULL REFERENCES accounts(id),
    period_start           TEXT,
    period_end             TEXT,
    file                   TEXT PRIMARY KEY,           -- path relative to the statements folder
    recon_status           TEXT NOT NULL,              -- complete | totals_missing | mismatch | failed
    rows                   INTEGER,
    parsed_debits_cents    INTEGER,
    parsed_credits_cents   INTEGER,
    expected_debits_cents  INTEGER,
    expected_credits_cents INTEGER,
    opening_balance_cents  INTEGER,
    closing_balance_cents  INTEGER,
    note                   TEXT
);
