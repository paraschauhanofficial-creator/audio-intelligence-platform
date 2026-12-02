"use client";
// The artists list now lives inside Artist Home.
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function ArtistsRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/projects/grow#artists"); }, [router]);
  return null;
}
