"use client";
// My requests — every support request you've raised, with the replies from NOKASHI support.
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import SupportInbox from "@/components/support/SupportInbox";

export default function MyRequestsPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}
function Inner() {
  const params = useSearchParams();
  return (
    <div>
      <p className="text-sm leading-relaxed mb-5 max-w-2xl" style={{ color: "var(--text-muted)" }}>
        Your support requests and our answers. You&apos;re notified when we reply — write back here any time, and a resolved request reopens when you reply.
      </p>
      <SupportInbox admin={false} initialId={params.get("id")} />
    </div>
  );
}
