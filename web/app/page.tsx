import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { OverviewScreen } from "@/components/screens/Overview";

export const metadata: Metadata = { title: "Overview" };

export default function OverviewPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Overview" />}>
      <OverviewScreen />
    </Suspense>
  );
}
