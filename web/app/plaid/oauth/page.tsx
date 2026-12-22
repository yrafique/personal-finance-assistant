import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { PlaidOAuthScreen } from "@/components/screens/PlaidOAuth";

export const metadata: Metadata = { title: "Finishing bank connection" };

export default function PlaidOAuthPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Finishing bank connection" />}>
      <PlaidOAuthScreen />
    </Suspense>
  );
}
