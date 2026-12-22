import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { AccountsScreen } from "@/components/screens/Accounts";

export const metadata: Metadata = { title: "Accounts" };

export default function AccountsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Accounts" />}>
      <AccountsScreen />
    </Suspense>
  );
}
