"use client";
// Trending now lives inside Artist Home.
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function TrendingRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/projects/grow#trending"); }, [router]);
  return null;
}
