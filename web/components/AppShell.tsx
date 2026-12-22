"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { formatCount, formatDay } from "@/lib/format";
import { useHealth, useReviewQueue } from "@/lib/hooks";
import { spring } from "@/lib/motion";
import {
  IconAcctLoan,
  IconAsk,
  IconBank,
  IconCalendar,
  IconClose,
  IconFlow,
  IconList,
  IconMenu,
  IconOverview,
  IconRepeat,
  IconReport,
  IconReview,
  IconSpending,
} from "./Icons";
import { useSheetDrag } from "./viz/useSheetDrag";

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  /** Tint of the glyph tile (Settings-style section colour). */
  tint: string;
  /** Carries ?month= across, so switching screens keeps the month in view. */
  monthAware?: boolean;
}

const NAV: NavItem[] = [
  { href: "/", label: "Overview", icon: IconOverview, tint: "#4c5bf0", monthAware: true },
  { href: "/spending", label: "Spending", icon: IconSpending, tint: "var(--c-spend)", monthAware: true },
  { href: "/flows", label: "Money flow", icon: IconFlow, tint: "var(--c-transfer)" },
  { href: "/transactions", label: "Transactions", icon: IconList, tint: "#8e8e93", monthAware: true },
  { href: "/review", label: "Review", icon: IconReview, tint: "var(--c-debt)" },
  { href: "/recurring", label: "Recurring", icon: IconRepeat, tint: "var(--c-invest)" },
  { href: "/calendar", label: "Calendar", icon: IconCalendar, tint: "var(--c-health)" },
  { href: "/loans", label: "Loans", icon: IconAcctLoan, tint: "var(--cat-transport)" },
  { href: "/accounts", label: "Accounts", icon: IconBank, tint: "var(--c-income)" },
  { href: "/ask", label: "Ask", icon: IconAsk, tint: "#7b5cf0" },
  { href: "/report", label: "Monthly report", icon: IconReport, tint: "#5856d6", monthAware: true },
];

type TintVars = CSSProperties & { "--nav-tint": string };

function NavGlyph({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <span className="nav-glyph" style={{ "--nav-tint": item.tint } as TintVars} aria-hidden="true">
      <Icon size={16} />
    </span>
  );
}

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function ReviewCount() {
  const { data } = useReviewQueue();
  if (!data || data.total === 0) return null;
  return (
    <span className="nav-count" aria-label={`${data.total} to review`}>
      {data.total > 99 ? "99+" : data.total}
    </span>
  );
}

function NavLinks({ onNavigate, pillId }: { onNavigate?: () => void; pillId: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const month = params.get("month");
  return (
    <ul className="nav-list">
      {NAV.map((item) => {
        const active = isActive(pathname, item.href);
        const href = item.monthAware && month ? `${item.href}?month=${month}` : item.href;
        return (
          <li key={item.href}>
            <Link
              href={href}
              className={`nav-link ${active ? "is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
            >
              {active ? <motion.span layoutId={pillId} className="nav-pill" transition={spring} aria-hidden="true" /> : null}
              <NavGlyph item={item} />
              <span className="nav-label">{item.label}</span>
              {item.href === "/review" ? <ReviewCount /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function NavFallback() {
  return (
    <ul className="nav-list">
      {NAV.map((item) => {
        return (
          <li key={item.href}>
            <Link href={item.href} className="nav-link">
              <NavGlyph item={item} />
              <span className="nav-label">{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DataStatus() {
  const { data, error } = useHealth();
  let text: string;
  let tone: "ok" | "warn" | "idle" = "idle";
  if (error) {
    text = "Service offline";
    tone = "warn";
  } else if (!data) {
    text = "Connecting…";
  } else {
    tone = data.ok ? "ok" : "warn";
    const when = data.last_import ? formatDay(data.last_import.slice(0, 10)) : null;
    text = `${formatCount(data.db_rows)} transactions${when ? ` · updated ${when}` : ""}`;
  }
  return (
    <div className="data-status">
      {process.env.NEXT_PUBLIC_SAMPLE === "1" ? <span className="badge badge-accent">Sample data</span> : null}
      <p className={`data-status-line is-${tone}`}>
        <span className="status-dot" aria-hidden="true" />
        {text}
      </p>
    </div>
  );
}

function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Personal Finance Assistant home">
      <svg width="26" height="26" viewBox="0 0 512 512" aria-hidden="true">
        <rect width="512" height="512" rx="115" fill="#5e5ce6" />
        <path d="M268 124H388M236 212H388M124 212H188M156 180V244M124 320H388M124 388H388" fill="none" stroke="#fff" strokeWidth="32" strokeLinecap="round" />
      </svg>
      <span>Personal Finance Assistant</span>
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const sheetDrag = useSheetDrag({ side: "left", size: 300, onDismiss: () => setMenuOpen(false) });

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    sheetRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const button = menuButton.current;
    return () => {
      window.removeEventListener("keydown", onKey);
      button?.focus();
    };
  }, [menuOpen]);

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <aside className="sidebar" aria-label="Sections">
        <Brand />
        <nav aria-label="Main">
          <Suspense fallback={<NavFallback />}>
            <NavLinks pillId="nav-pill-sidebar" />
          </Suspense>
        </nav>
        <DataStatus />
      </aside>

      <header className="topbar">
        <button
          ref={menuButton}
          type="button"
          className="icon-btn"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-controls="mobile-nav"
          onClick={() => setMenuOpen(true)}
        >
          <IconMenu size={22} />
        </button>
        <Brand />
        <span className="topbar-spacer" />
      </header>

      <AnimatePresence>
        {menuOpen ? (
          <>
            <motion.div
              key="scrim"
              className="scrim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={spring}
              onClick={() => setMenuOpen(false)}
            />
            <motion.div
              key="sheet"
              id="mobile-nav"
              ref={sheetRef}
              className="nav-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Menu"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={spring}
              {...sheetDrag}
            >
              <div className="nav-sheet-header">
                <Brand />
                <button type="button" className="icon-btn" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
                  <IconClose size={20} />
                </button>
              </div>
              <nav aria-label="Main">
                <Suspense fallback={<NavFallback />}>
                  <NavLinks onNavigate={() => setMenuOpen(false)} pillId="nav-pill-sheet" />
                </Suspense>
              </nav>
              <DataStatus />
            </motion.div>
          </>
        ) : null}
      </AnimatePresence>

      <main id="main" className="main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
