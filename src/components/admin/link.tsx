"use client";

import NextLink, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

function LinkWait() {
  const { pending } = useLinkStatus();
  return pending ? <span className="link-wait" role="status" aria-label="טוען" /> : null;
}

/**
 * The back office's link: shows a thin bar at the top of the screen while the next page loads. It takes the place of a loading.tsx,
 * and there must not be one under /admin: with it, Next 15.5 sometimes fetched the new page and never showed it, so a click did nothing.
 */
export default function Link({ children, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink {...props}>
      {children}
      <LinkWait />
    </NextLink>
  );
}
