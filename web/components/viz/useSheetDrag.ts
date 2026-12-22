"use client";

import { useReducedMotion, type PanInfo } from "motion/react";
import { useCallback } from "react";

/**
 * Drag-to-dismiss for sheets and drawers (apple-motion §2–§9). Spread the
 * returned props on the sheet's motion.div (the one whose `animate`/`exit`
 * already move it on the same axis):
 * - tracks the pointer 1:1 from where it was grabbed (Motion's drag),
 * - free toward dismissal, rubber-bands toward the open edge,
 * - on release projects the momentum (Apple's decay: v/1000·d/(1−d), d = 0.998)
 *   and either dismisses (the exit animation starts from where the finger let go)
 *   or springs home carrying the release velocity, with a little bounce because
 *   a flick preceded it.
 *
 * `side` is the edge the sheet is attached to: "right" drawers dismiss to the
 * right, "bottom" sheets dismiss down, "left" menus dismiss left.
 */
export function useSheetDrag({
  side,
  size,
  onDismiss,
  enabled = true,
}: {
  side: "left" | "right" | "bottom";
  /** Rough size of the sheet along the drag axis, px. */
  size: number;
  onDismiss: () => void;
  enabled?: boolean;
}) {
  const reduce = useReducedMotion();
  const axis: "x" | "y" = side === "bottom" ? "y" : "x";
  const dir = side === "left" ? -1 : 1; // the direction that closes the sheet

  const onDragEnd = useCallback(
    (_e: PointerEvent | MouseEvent | TouchEvent, info: PanInfo) => {
      const v = (axis === "y" ? info.velocity.y : info.velocity.x) * dir;
      const pos = (axis === "y" ? info.offset.y : info.offset.x) * dir;
      const d = 0.998;
      const projected = pos + ((v / 1000) * d) / (1 - d);
      if (projected > size * 0.5) onDismiss();
    },
    [axis, dir, size, onDismiss],
  );

  if (!enabled) return {};

  const constraints = axis === "y" ? { top: 0, bottom: 0 } : { left: 0, right: 0 };
  const elastic = axis === "y" ? { top: 0.06, bottom: 1 } : dir > 0 ? { left: 0.06, right: 1 } : { left: 1, right: 0.06 };

  return {
    drag: axis,
    dragConstraints: constraints,
    dragElastic: elastic,
    dragMomentum: false,
    // Springing home after a flick: damping ~0.8 (a little bounce), response ~0.3s.
    dragTransition: reduce
      ? { bounceStiffness: 1000, bounceDamping: 100 }
      : { bounceStiffness: 420, bounceDamping: 33 },
    dragDirectionLock: true,
    onDragEnd,
  } as const;
}
