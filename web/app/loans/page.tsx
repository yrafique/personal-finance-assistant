import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { LoansScreen } from "@/components/screens/Loans";

export const metadata: Metadata = { title: "Loans" };

export default function LoansPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Loans" />}>
      <LoansScreen />
    </Suspense>
  );
}
