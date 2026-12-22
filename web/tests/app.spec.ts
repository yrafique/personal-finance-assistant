import { expect, test, type Page } from "@playwright/test";

const money = (cents: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(Math.abs(cents) / 100);
const get = async (page: Page, path: string) => (await page.request.get(path)).json();

let problems: string[];
let linking = false; // only the bank test may ask for Plaid's script, and it gets a stand-in
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    const { protocol, hostname } = new URL(r.url());
    if (protocol.startsWith("http") && hostname !== "127.0.0.1" && !(linking && hostname === "cdn.plaid.com")) problems.push(`request left the machine: ${hostname}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

test("overview shows the engine's totals for the last full month", async ({ page }) => {
  const june = await get(page, "/api/summary?month=2026-06");
  await page.goto("/");
  const hero = page.getByRole("region", { name: /June 2026 at a glance/ });
  await expect(hero).toContainText(money(june.spend_cents));
  await expect(hero).toContainText(money(june.income_cents));
  await expect(hero).toContainText(money(june.net_cents));
  await expect(page.locator(".recharts-surface").first()).toBeVisible();
});

test("spending drills from category to merchant to purchase", async ({ page }) => {
  const june = await get(page, "/api/summary?month=2026-06");
  const groceries = june.by_category.find((c: { category: string }) => c.category === "Groceries");
  await page.goto("/spending?month=2026-06");
  await page.getByRole("button", { name: /^Groceries/ }).click();
  await expect(page.locator(".big-number")).toContainText(money(groceries.cents));
  await page.getByRole("button", { name: /SOBEYS/ }).click();
  await expect(page.getByRole("table")).toContainText("SOBEYS");
});

test("a category picked in review reaches the ledger and leaves the queue", async ({ page }) => {
  const before = await get(page, "/api/review-queue");
  await page.goto("/review");
  await page.getByLabel(/^Change category for/).first().selectOption("Education");
  await expect.poll(async () => (await get(page, "/api/review-queue")).total).toBe(before.total - 1);
  const saved = await get(page, "/api/transactions?category=Education");
  expect(saved.items.map((t: { id: string }) => t.id)).toContain(before.items[0].id);
});

test("accounts show each statement checked to the cent", async ({ page }) => {
  await page.goto("/accounts");
  await expect(page.locator(".recon-summary")).toContainText("12 exact");
  await expect(page.locator(".recon-summary")).toContainText("0 differ");
});

test("recurring and transactions render", async ({ page }) => {
  await page.goto("/recurring");
  await expect(page.getByRole("table")).toContainText("DROPBOX");
  await page.goto("/transactions?month=all&q=dropbox");
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(7);
});

test("ask says Claude is off", async ({ page }) => {
  await page.goto("/ask");
  await page.getByRole("button", { name: /subscriptions/ }).click();
  await expect(page.getByText(/Claude is off/)).toBeVisible();
  problems = problems.filter((p) => !p.includes("503")); // the browser logs the refused request itself
});

test("money flow adds up and opens the purchases behind a band", async ({ page }) => {
  const graph = await get(page, "/api/flows?from=2026-06&to=2026-06");
  const june = await get(page, "/api/summary?month=2026-06");
  const spent = graph.nodes.filter((n: { kind: string }) => n.kind === "category").map((n: { id: string }) => n.id);
  const into = graph.links.filter((l: { target: string }) => spent.includes(l.target));
  expect(into.reduce((s: number, l: { cents: number }) => s + l.cents, 0)).toBe(june.spend_cents);
  await page.goto("/flows?from=2026-06&to=2026-06");
  await page.getByRole("button", { name: /^Groceries: / }).click();
  await expect(page.locator("#flow-detail")).toContainText(money(june.by_category.find((c: { category: string }) => c.category === "Groceries").cents));
  await expect(page.locator("#flow-detail")).toContainText("SOBEYS");
});

test("the report states the month's totals", async ({ page }) => {
  const june = await get(page, "/api/summary?month=2026-06");
  await page.goto("/report");
  await expect(page.locator(".prose")).toContainText(`You brought in ${money(june.income_cents)} and spent ${money(june.spend_cents)}`);
});

test("a loan added by hand stops its payments counting as spending", async ({ page }) => {
  const before = await get(page, "/api/summary?month=2026-06");
  await page.goto("/loans");
  await page.getByRole("button", { name: "Add a loan" }).click();
  await page.getByLabel("Name").fill("E-bike loan");
  await page.getByLabel("Date it started").fill("2026-01-20");
  await page.getByLabel("Amount borrowed").fill("2360");
  await page.getByLabel("Yearly interest rate").fill("8.4");
  await page.getByLabel("Monthly payment").fill("205.90");
  await page.getByLabel("What it paid for").selectOption("Shopping");
  await page.getByLabel("Words your bank prints").fill("LAKESHORE CYCLE LOAN");
  await page.getByRole("button", { name: "Add loan" }).click();
  await expect(page.getByText("5 payments found in your accounts")).toBeVisible();
  const [loan] = await get(page, "/api/loans");
  await expect(page.getByRole("region", { name: "Loan totals" })).toContainText(money(loan.balance_cents));
  const after = await get(page, "/api/summary?month=2026-06");
  const interest = after.by_category.find((c: { category: string }) => c.category === "Interest").cents;
  expect(after.spend_cents).toBe(before.spend_cents - 20590 + interest);
});

test("the calendar shows what is due, and the overview the coming week", async ({ page }) => {
  await page.goto("/calendar");
  await page.getByRole("button", { name: /^July 10, / }).click();
  await expect(page.getByRole("dialog")).toContainText("E-bike loan");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "List" }).click();
  await expect(page.locator('[data-kind="bill"]').first()).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Next 7 days" }).getByRole("link")).toHaveCount(7);
});

test("a connected bank adds only what the statements lack", async ({ page }) => {
  linking = true;
  await page.route("https://cdn.plaid.com/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Plaid = { create: (c) => (setTimeout(() => c.onLoad?.()), { exit() {}, destroy() {}, open: () => c.onSuccess("public-invented",
        { institution: { institution_id: "ins_0" }, accounts: [{ mask: "0001", subtype: "checking" }] }) }) };`,
    }),
  );
  const june = await get(page, "/api/summary?month=2026-06");
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Connect a bank" }).click();
  await page.getByLabel("Where Scotiabank Chequing goes").selectOption("Scotiabank chequing");
  await page.getByLabel("Where Scotiabank Savings goes").selectOption("new");
  await expect(page.getByText("Feeds Scotiabank chequing")).toBeVisible();
  await expect(page.getByText(/^Synced /)).toBeVisible();
  await expect(page.getByText("From the bank").first()).toBeVisible();
  const after = await get(page, "/api/summary?month=2026-06");
  expect(after.spend_cents).toBe(june.spend_cents);
  await page.goto("/transactions?month=2026-07");
  await expect(page.getByRole("table")).toContainText("Pending");
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByText("No banks connected")).toBeVisible();
  linking = false;
});
