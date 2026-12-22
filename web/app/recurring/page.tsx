import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { RecurringScreen } from "@/components/screens/Recurring";

export const metadata: Metadata = { title: "Recurring" };

export default function RecurringPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Recurring" />}>
      <RecurringScreen />
    </Suspense>
  );
}
