"use client";

import { MoonIcon, SunIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { THEME_KEY } from "@/components/dashboard/theme-script";

export function ThemeToggle() {
  const toggle = () => {
    const dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
    } catch {
      // Storage can be blocked; the theme still applies to this page.
    }
  };
  // Both icons render and CSS picks one, so server and client markup match.
  return (
    <Button aria-label="Toggle light or dark theme" onClick={toggle} size="icon-sm" variant="ghost">
      <SunIcon aria-hidden className="hidden dark:block" />
      <MoonIcon aria-hidden className="dark:hidden" />
    </Button>
  );
}
