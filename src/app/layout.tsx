import type { Metadata } from "next";

import { themeScript } from "@/components/dashboard/theme-script";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI App Factory",
  description: "Mission Control for generating and iterating on local apps.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script changes <html>'s class before React hydrates.
    <html className="h-full antialiased" lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
