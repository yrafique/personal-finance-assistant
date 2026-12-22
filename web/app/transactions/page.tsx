import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { TransactionsScreen } from "@/components/screens/Transactions";

export const metadata: Metadata = { title: "Transactions" };

export default function TransactionsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Transactions" />}>
      <TransactionsScreen />
    </Suspense>
  );
}
