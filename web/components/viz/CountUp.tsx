"use client";

import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { formatMoney, type MoneyOptions } from "@/lib/format";

/**
 * Money that counts up to its value when it first appears or changes (about
 * ~0.8s, ease-out). The final text is exactly formatMoney(cents); with reduced
 * motion it is shown at once. Tabular figures keep the width steady.
 */
export function CountUpMoney({
  cents,
  className = "",
  from,
  ...opts
}: MoneyOptions & { cents: number; className?: string; from?: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState<number>(reduce ? cents : (from ?? 0));
  const last = useRef<number>(reduce ? cents : (from ?? 0));

  useEffect(() => {
    if (reduce) {
      last.current = cents;
      return;
    }
    const start = last.current;
    if (start === cents) return;
    // A decelerating tween rather than a spring: a spring's long tail on large cent
    // values keeps the last digits ticking for seconds. Not gesture-driven, so a tween is fine.
    const controls = animate(start, cents, {
      duration: 0.8,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        last.current = v;
        setShown(Math.round(v));
      },
      onComplete: () => {
        last.current = cents;
        setShown(cents);
      },
    });
    return () => controls.stop();
  }, [cents, reduce]);

  return <span className={`money countup ${className}`}>{formatMoney(reduce ? cents : shown, opts)}</span>;
}
