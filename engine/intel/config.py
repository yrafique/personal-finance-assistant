"""Models, thresholds and the category taxonomy."""
from __future__ import annotations

import os

CLAUDE_CATEGORIZE_MODEL = "claude-haiku-5-5"
CLAUDE_ASK_MODEL = "claude-sonnet-5-5"

# Local models (Apple Silicon, mlx).
LOCAL_LLM_MODEL = os.environ.get("LEDGER_LOCAL_LLM_MODEL", "mlx-community/Qwen3.5-9B-4bit")
EMBED_MODEL = os.environ.get("LEDGER_EMBED_MODEL", "mlx-community/Qwen3-Embedding-0.6B-8bit")

EMBED_MIN_SIMILARITY = 0.95    # near-identical merchant strings only; lower is unreliable
CLAUDE_MIN_CONFIDENCE = 0.70   # = the review-queue threshold
ALIAS_MIN_CONFIDENCE = 0.75
CLAUDE_BATCH_SIZE = 40

# One slow or stuck batch must never stall a run.
CLAUDE_BATCH_TIMEOUT_S = 120.0
CLAUDE_BATCH_RETRIES = 2
CLAUDE_MAX_FAILED_BATCHES = 3
LOCAL_LLM_BATCH_TIMEOUT_S = 60.0
LOCAL_LLM_STEP_BUDGET_S = 300.0


def flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in ("1", "true", "yes", "on")


# Money actually consumed. Order is the order shown to models.
SPEND_CATEGORIES = (
    "Rent", "Utilities", "Phone & Internet", "Insurance",
    "Groceries", "Dining Out", "Food Delivery", "Coffee", "Alcohol",
    "Transit", "Rideshare & Car Share", "Gas", "Parking", "Car",
    "Shopping", "Online Shopping", "Electronics", "Clothing", "Home",
    "Subscriptions", "Software", "Entertainment",
    "Health", "Pharmacy", "Fitness", "Personal Care",
    "Travel", "Education", "Gifts & Charity",
    "Interest", "Bank Fees", "Loan Payment", "Cash", "Transfers to people", "Taxes & Government", "Other",
)
# Money that is not spending, and the flow each one stands for.
FLOW_FOR_CATEGORY = {
    "Income": "income", "Refund": "refund", "Card Payment": "card_payment", "Transfer": "own_transfer",
    "Investment": "investment_transfer", "Retirement Withdrawal": "retirement_withdrawal",
    "Loan Proceeds": "loan_proceeds",
}
CATEGORY_FOR_FLOW = {f: c for c, f in FLOW_FOR_CATEGORY.items()}
CATEGORIES = SPEND_CATEGORIES + tuple(FLOW_FOR_CATEGORY)


def fits_flow(category: str | None, flow: str) -> bool:
    """A spend row takes a spend category, a refund a spend category or Refund, any other flow its own category."""
    if category is None or category == CATEGORY_FOR_FLOW.get(flow):
        return True
    return flow in ("spend", "refund") and category in SPEND_CATEGORIES
