import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/Page";
import { ReviewScreen } from "@/components/screens/Review";

export const metadata: Metadata = { title: "Review" };

export default function ReviewPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Review" />}>
      <ReviewScreen />
    </Suspense>
  );
}
