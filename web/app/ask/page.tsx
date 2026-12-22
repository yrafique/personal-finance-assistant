import type { Metadata } from "next";
import { AskScreen } from "@/components/screens/Ask";

export const metadata: Metadata = { title: "Ask" };

// No Suspense boundary: the Ask screen reads no search params and never suspends, so the
// whole screen is in the prerendered shell instead of being revealed by a streamed swap
// (which React throttles to ~300 ms).
export default function AskPage() {
  return <AskScreen />;
}
