"use client";

import { useViewer } from "@/lib/viewer-client";

/** The name of the account link: "sign in", or the visitor's own area once this browser is known to be signed in. */
export function AccountLabel({ out, mine }: { out: string; mine: string }) {
  return useViewer().signedIn ? mine : out;
}
