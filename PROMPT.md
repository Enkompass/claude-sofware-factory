Build a local, full-stack "AI App Factory" web application with a modern GUI that allows me to generate, preview, and iterate on full-stack web apps from a single natural-language prompt.

### 1. Core Architecture & Tech Stack
- **Frontend (GUI):** Next.js (App Router), TypeScript, Tailwind CSS, Lucide Icons, and `xterm.js` (or a clean streaming log viewer).
- **Backend / Orchestrator:** Next.js API Routes (or a lightweight Node.js/Express server) using Server-Sent Events (SSE) for real-time streaming to the UI.
- **Agent Engine:** Integrate the `@anthropic-ai/claude-agent-sdk` (or spawn headless `claude -p` CLI processes with `--output-format stream-json`) so the factory uses my local Claude Code authentication/environment to execute file writes, bash commands, and builds inside isolated project workspaces.
- **Workspace Isolation:** Every generated app must be created in its own isolated subdirectory under `./workspaces/<project-slug>/` so it never interferes with the App Factory's own codebase.

### 2. Multi-Agent Pipeline (The "Factory" Assembly Line)
When a user submits an app idea in the GUI, run a sequential, stateful agent pipeline where each stage produces artifacts before passing context to the next:
1. **Product Manager Agent:** Takes the raw prompt and outputs a structured `PRD.md` (user stories, features, data models, and tech stack).
2. **Architect Agent:** Reads `PRD.md`, designs the directory structure, database schema, and API contracts, and writes `ARCHITECTURE.md` plus a `CLAUDE.md` file tailored to the new app.
3. **Builder Agent:** Scaffolds the application inside `./workspaces/<project-slug>/`, installs dependencies, writes clean TypeScript/React code, and sets up mock/local data (e.g., SQLite or JSON store) so the app works immediately out of the box.
4. **QA & DevOps Agent:** Runs `npm run build` and linting inside the workspace, fixes any TypeScript or build errors automatically in a self-healing loop (up to 3 retries), and starts the dev server on an available port.

### 3. GUI Features & Layout
Design a sleek, "Mission Control" dashboard with light and dark mode featuring the following panels all sourced from shadcn.io using the MCP:
- **Left Sidebar (Project History):** List of previously generated apps in `./workspaces/`, showing build status (Building, Running, Failed), port number, and quick actions (Open App, Delete, Rebuild).
- **Top Prompt Bar & Config:** A rich prompt input box with presets (e.g., "SaaS Dashboard", "CRUD Tracker", "AI Tool"), stack toggles, and a **"Build App"** button.
- **Center Stage (Live Assembly Line & Preview):**
  - **Pipeline Stepper:** Visual progress indicator showing which agent is currently active (PM -> Architect -> Builder -> QA) with token/cost metrics and elapsed time.
  - **Live App Preview:** An embedded `<iframe>` that automatically loads `http://localhost:<assigned-port>` once the QA agent confirms the dev server is running, with a refresh button and "Open in New Tab" link.
  - **File Explorer & Code Viewer:** A collapsible tree view of `./workspaces/<project-slug>/` to inspect generated files (`PRD.md`, `CLAUDE.md`, source code).
- **Bottom/Right Drawer (Real-Time Agent Logs):** A streaming terminal/log output displaying live tool calls, file edits, and bash outputs from the active Claude agent.
- **Iteration Chat:** Once an app is running, allow me to type follow-up requests (e.g., "Add a dark mode toggle" or "Fix the chart layout") that invoke the Builder + QA agents on that specific workspace and hot-reload the preview.


### 4. Execution Plan
Before writing application code:
1. Inspect the current directory to ensure it is clean.
2. Create an `IMPLEMENTATION_PLAN.md` detailing the folder structure, SSE streaming protocol, port-management utility, and agent prompt templates.
3. Ask for my confirmation on the plan, then scaffold and build the entire AI App Factory step-by-step, verifying that `npm run dev` starts cleanly with zero TypeScript errors.

