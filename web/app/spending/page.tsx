import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { SpendingScreen } from "@/components/screens/Spending";

export const metadata: Metadata = { title: "Spending" };

export default function SpendingPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Spending" />}>
      <SpendingScreen />
    </Suspense>
  );
}
