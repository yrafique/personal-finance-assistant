import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { ReportScreen } from "@/components/screens/Report";

export const metadata: Metadata = { title: "Monthly report" };

export default function ReportPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Monthly report" />}>
      <ReportScreen />
    </Suspense>
  );
}
