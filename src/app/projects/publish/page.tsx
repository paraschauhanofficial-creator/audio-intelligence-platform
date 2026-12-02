"use client";
// Publish now lives inside Artist Home. Keeps ?connected / ?error from the OAuth callbacks.
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function PublishRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace(`/projects/grow${window.location.search}#publish`); }, [router]);
  return null;
}
