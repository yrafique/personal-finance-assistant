import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { FlowsScreen } from "@/components/screens/Flows";

export const metadata: Metadata = { title: "Money flow" };

export default function FlowsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Money flow" />}>
      <FlowsScreen />
    </Suspense>
  );
}
