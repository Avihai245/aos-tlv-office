"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pageView } from "@/lib/pixel";

/** One Meta Pixel page view per public page. Does nothing without a pixel ID or before the visitor agrees. */
export function PixelPageView() {
  const path = usePathname();
  useEffect(() => pageView(), [path]);
  return null;
}
