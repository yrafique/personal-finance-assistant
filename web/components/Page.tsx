"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { spring } from "@/lib/motion";
import { Skeleton, SkeletonRows } from "./ui";

/** Each screen settles in from just below; with reduced motion it only fades. */
export function Page({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={`page ${className}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
    >
      {children}
    </motion.div>
  );
}

export function PageSkeleton({ title }: { title: string }) {
  return (
    <div className="page" aria-busy="true">
      <header className="page-header">
        <h1 className="t-large-title">{title}</h1>
      </header>
      <div className="card">
        <Skeleton height={28} width="40%" />
        <div style={{ height: 16 }} />
        <SkeletonRows rows={4} />
      </div>
    </div>
  );
}
