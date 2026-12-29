"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Viewer } from "./types";
import { loadViewer } from "./viewer";

/**
 * Who is signed in, for the public pages. Their HTML is shared by all visitors and kept close to them by the CDN, so nothing about the
 * visitor may be rendered on the server there: the browser fills it in from its own session.
 */
type State = { ready: boolean; signedIn: boolean; viewer: Viewer | null };

const START: State = { ready: false, signedIn: false, viewer: null };
let state = START;
let started = false;
let run = 0;
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  listeners.forEach((l) => l());
};

/** Whether this browser holds a sign-in cookie. Visitors without one never download the sign-in code. */
export const hasSession = () => /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(document.cookie);

/** Reads the visitor again: on the first use, and after signing in or out. */
export async function refreshViewer(): Promise<Viewer | null> {
  started = true;
  const mine = ++run;
  if (!hasSession()) {
    set({ ready: true, signedIn: false, viewer: null });
    return null;
  }
  set({ ...state, signedIn: true });
  let viewer: Viewer | null = null;
  try {
    const { createClient } = await import("./supabase/client");
    const supabase = createClient();
    const { data } = await supabase.auth.getSession();
    if (data.session) viewer = await loadViewer(supabase, data.session.user.id);
  } catch {
    // Offline or a failed request: treat as signed out here; the database still checks every action.
  }
  if (mine === run) set({ ready: true, signedIn: !!viewer, viewer });
  return viewer;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useViewer(): State {
  const s = useSyncExternalStore(subscribe, () => state, () => START);
  useEffect(() => {
    if (!started) void refreshViewer();
  }, []);
  return s;
}
