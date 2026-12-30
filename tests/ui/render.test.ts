import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Dashboard } from "@/components/dashboard/dashboard";
import { LogDrawer } from "@/components/dashboard/log-drawer";

describe("dashboard server render", () => {
  it("renders the empty Mission Control shell", () => {
    const html = renderToString(createElement(Dashboard));
    for (const text of ["Mission Control", "Build App", "SaaS Dashboard", "Architect", "Agent logs"]) {
      expect(html).toContain(text);
    }
  });

  it("renders agent output as text, never as markup", () => {
    const logs = [{ id: 1, kind: "text" as const, label: "agent", text: "<img src=x onerror=alert(1)>" }];
    const html = renderToString(createElement(LogDrawer, { logs, connected: true }));
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
  });
});
