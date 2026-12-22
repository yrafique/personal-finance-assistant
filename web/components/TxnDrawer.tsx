"use client";

import { AnimatePresence, motion, useDragControls } from "motion/react";
import { useEffect, useRef, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAccountLookup } from "@/lib/edit";
import { METHOD_LABELS, flowLabel } from "@/lib/flows";
import { formatDayLong, formatPercent, normalizeConfidence } from "@/lib/format";
import { useMediaQuery } from "@/lib/hooks";
import { spring } from "@/lib/motion";
import type { Transaction } from "@/lib/types";
import { IconClose } from "./Icons";
import { Badge, Money } from "./ui";
import { CategoryChip } from "./viz/CategoryIcon";
import { Monogram } from "./viz/Monogram";
import { useSheetDrag } from "./viz/useSheetDrag";
import "./txn.css";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The details of one transaction: a side panel on wide screens, a bottom sheet on phones. */
export function TxnDrawer({ txn, onClose }: { txn: Transaction | null; onClose: () => void }) {
  const narrow = useMediaQuery("(max-width: 759px)");
  const accounts = useAccountLookup();
  const closeRef = useRef<HTMLButtonElement>(null);
  const controls = useDragControls();
  // Drag the panel by its header (or the grip) to dismiss: right on wide screens, down as a sheet.
  const sheetDrag = useSheetDrag({ side: narrow ? "bottom" : "right", size: narrow ? 460 : 440, onDismiss: onClose });
  const startDrag = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a, input, select")) return;
    controls.start(e);
  };
  const openId = txn ? String(txn.id) : null;

  useEffect(() => {
    if (!openId) return;
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [openId, onClose]);

  const hidden = narrow ? { y: "100%" } : { x: "100%" };
  const shown = narrow ? { y: 0 } : { x: 0 };
  const conf = txn ? normalizeConfidence(txn.confidence) : null;
  // Rendered into <body> so no transformed ancestor can trap the fixed panel.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {txn ? (
        <>
          <motion.div key="scrim" className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={spring} onClick={onClose} />
          <motion.aside
            key="drawer"
            className={`drawer ${narrow ? "is-sheet" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="drawer-title"
            initial={hidden}
            animate={shown}
            exit={hidden}
            transition={spring}
            {...sheetDrag}
            dragControls={controls}
            dragListener={false}
          >
            {narrow ? (
              <span className="sheet-grabber" aria-hidden="true" onPointerDown={startDrag} />
            ) : (
              <span className="drawer-grip" aria-hidden="true" onPointerDown={startDrag} />
            )}
            <header className="drawer-header" onPointerDown={startDrag}>
              <Monogram name={txn.merchant || txn.description_raw} category={txn.category} size={52} className="drawer-mono" />
              <div className="drawer-heading">
                <p className="t-footnote secondary">{formatDayLong(txn.posted_date)}</p>
                <h2 id="drawer-title" className="drawer-title">
                  {txn.merchant || txn.description_raw}
                </h2>
              </div>
              <button ref={closeRef} type="button" className="icon-btn" aria-label="Close details" onClick={onClose}>
                <IconClose size={20} />
              </button>
              <p className="drawer-amount">
                <Money cents={txn.amount_cents} currency={txn.currency} tone="inflow" sign="always" />
              </p>
              <div className="drawer-chips">
                <CategoryChip name={txn.category ?? "Uncategorized"} />
                <Badge>{flowLabel(txn.flow)}</Badge>
              </div>
            </header>

            <div className="drawer-body">
              <section aria-labelledby="drawer-details">
                <h3 id="drawer-details" className="drawer-section-title">
                  Details
                </h3>
                <dl className="kv">
                  <Row label="Account">{accounts.label(txn.account_id)}</Row>
                  <Row label="Category">{txn.category ?? "Uncategorized"}</Row>
                  <Row label="Kind">{flowLabel(txn.flow)}</Row>
                  <Row label="On the statement">
                    <span className="mono-ish">{txn.description_raw}</span>
                  </Row>
                  {txn.method ? (
                    <Row label="Categorized by">
                      {METHOD_LABELS[txn.method] ?? txn.method}
                      {conf !== null && txn.method !== "manual" ? <span className="secondary"> · {formatPercent(conf)} sure</span> : null}
                    </Row>
                  ) : null}
                  {txn.note ? <Row label="Note">{txn.note}</Row> : null}
                </dl>
              </section>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
