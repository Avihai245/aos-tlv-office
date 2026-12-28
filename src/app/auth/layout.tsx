import type { Metadata, Viewport } from "next";

export const metadata: Metadata = { title: "AOS", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

/** Shown for a moment while a sign-in finishes, so it carries no stylesheet or fonts of its own. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#fbf9f4", color: "#0f0e0c", font: "400 18px/1.6 system-ui, sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
