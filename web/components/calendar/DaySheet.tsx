"use client";

import { AnimatePresence, motion, useDragControls, useReducedMotion } from "motion/react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { IconClose } from "@/components/Icons";
import { EmptyState, Money } from "@/components/ui";
import { useSheetDrag } from "@/components/viz/useSheetDrag";
import { relativeDays, todayISO } from "@/lib/format";
import { useMediaQuery } from "@/lib/hooks";
import { spring } from "@/lib/motion";
import { netCents } from "./data";
import { formatWeekdayLong } from "./dates";
import { EventDetail } from "./parts";
import type { CalendarEvent } from "./types";
import "./calendar.css";

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** One day's items: a side panel on wide screens, a bottom sheet on phones. */
export function DaySheet({
  date,
  events,
  onClose,
}: {
  date: string | null;
  events: CalendarEvent[];
  onClose: () => void;
}) {
  const narrow = useMediaQuery("(max-width: 759px)");
  const reduce = useReducedMotion();
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const open = date !== null;
  // Drag the header (or the grabber) to dismiss: down on a phone, toward the edge on a wide screen.
  // The list in the body keeps scrolling normally.
  const controls = useDragControls();
  const sheetDrag = useSheetDrag({
    side: narrow ? "bottom" : "right",
    size: narrow ? 520 : 440,
    onDismiss: onClose,
  });

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      // Keep focus inside the sheet while it is open.
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panelRef.current.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [open]);

  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (!mounted) return null;

  const hidden = reduce ? { opacity: 0 } : narrow ? { y: "100%" } : { x: "100%" };
  const shown = reduce ? { opacity: 1 } : narrow ? { y: 0 } : { x: 0 };
  const net = netCents(events);
  const today = todayISO();
  const count = events.length;

  return createPortal(
    <AnimatePresence>
      {date ? (
        <>
          <motion.div
            key="cal-scrim"
            className="scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={spring}
            onClick={onClose}
          />
          <motion.aside
            key="cal-sheet"
            ref={panelRef}
            className={`drawer cal-sheet ${narrow ? "is-sheet" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cal-sheet-title"
            data-date={date}
            initial={hidden}
            animate={shown}
            exit={hidden}
            transition={spring}
            {...sheetDrag}
            dragListener={false}
            dragControls={controls}
          >
            <div
              className="cal-sheet-handle"
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest("button")) return;
                controls.start(e);
              }}
            >
              {narrow ? <span className="sheet-grabber" aria-hidden="true" /> : null}
              <header className="drawer-header">
                <div style={{ minWidth: 0 }}>
                  <p className="t-footnote secondary">{date === today ? "Today" : relativeDays(date, today).replace(/^./, (c) => c.toUpperCase())}</p>
                  <h2 id="cal-sheet-title" className="drawer-title">
                    {formatWeekdayLong(date)}
                  </h2>
                  <p className="cal-sheet-summary">
                    {count === 0 ? "Nothing scheduled" : `${count} ${count === 1 ? "item" : "items"}`}
                    {count > 0 && net !== 0 ? (
                      <>
                        {" · net "}
                        <Money cents={net} tone="inflow" sign={net > 0 ? "always" : "auto"} />
                      </>
                    ) : null}
                  </p>
                </div>
                <button ref={closeRef} type="button" className="icon-btn" aria-label="Close day" onClick={onClose}>
                  <IconClose size={20} />
                </button>
              </header>
            </div>
            <div className="drawer-body">
              {count === 0 ? (
                <EmptyState art="calendar" title="Nothing on this day" body="No bills, pay or statements are expected." />
              ) : (
                <ul className="cal-items" aria-label={`Items on ${formatWeekdayLong(date)}`}>
                  {events.map((e) => (
                    <EventDetail key={e.id} event={e} />
                  ))}
                </ul>
              )}
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
