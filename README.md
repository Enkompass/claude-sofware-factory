# AI App Factory

A local, single-user web app: describe an app in one prompt and get a running Next.js app you can preview and
change by chatting. Four agents run in order (Product Manager, Architect, Builder, QA).

## Requirements

- macOS (the sandbox settings were proven there)
- Node.js 22.5 or newer (generated apps may use `node:sqlite`)
- The `claude` CLI on your `PATH`, already logged in

## Run

```sh
npm install
npm run dev
```

Open the sign-in link the server prints:

```
Sign in: http://127.0.0.1:3000/api/auth?token=...
```

The link is printed on the first request to the server, so if you do not see it yet, open
<http://127.0.0.1:3000> once. It sets a cookie that lasts a year. The token is stored in `.factory-data/token`;
delete that file and restart to replace it.

Use `127.0.0.1`, not `localhost`. Page requests on `localhost` are redirected, and the API rejects them.

| Variable | Default | Meaning |
|---|---|---|
| `FACTORY_MAX_BUDGET_USD` | `5` | Spending cap per run, shared by all stages |
| `FACTORY_RUNNER` | unset | `fake` runs the pipeline without calling a model |
| `PORT` | `3000` | Factory port. Previews use 4100-4199 |

`npm test` runs the unit tests; `npm run typecheck` and `npm run lint` check the code.

## How a run works

1. The starter in `templates/next-app` is copied to `workspaces/<slug>/` and installed with `npm ci`.
2. PM writes `PRD.md`, Architect writes `ARCHITECTURE.md` and `CLAUDE.md`, Builder writes the app.
3. The factory runs `npm run build` and `npm run lint`. The QA agent is called only if one fails, at most three
   times. A fix that changes lint or TypeScript config or the build scripts, or adds `ignoreBuildErrors`,
   `@ts-ignore`, `@ts-nocheck` or `eslint-disable`, is reverted.
4. The dev server is started and the project is marked running.

One run at a time. A follow-up request resumes the Builder's session and keeps the server running (it restarts
only if `package.json` changed). **Rebuild empties the workspace** and builds again from the original prompt, so
follow-up changes are lost. Cost figures are the SDK's estimates, not a bill.

## Safety model

The factory runs model-written code on your machine.

- **File tools:** a hook resolves real paths (symlinks and `..` included) and denies anything outside the
  workspace, and any tool the stage was not given.
- **Commands:** the agents' Bash and the factory's install, build, lint and dev server run sandboxed. Writes are
  limited to the workspace, the factory's npm cache and temporary directories; the network to the npm registry.
- **Environment:** child processes get an allowlist of variables, not your shell's secrets.
- **Settings:** agents load none of your global or project Claude settings, hooks, plugins or MCP servers.
- **API:** the server binds `127.0.0.1`, accepts only that `Host`, requires the sign-in cookie, and rejects
  state-changing requests from any other `Origin`. Previews are framed only from `localhost`.

## Limits

The sandbox reduces risk. It is not a container or a virtual machine.

- Generated code can **read** most of your files. Only `~/.ssh`, `~/.aws`, `~/.config/gh`, `.env.local` and the
  factory token are blocked. That includes browser profiles, where the sign-in cookie is stored.
- Generated code can reach other services on your localhost. Anything there without authentication is exposed.
- Cookies are not separated by port. Do not open a preview under `127.0.0.1` (for example
  `http://127.0.0.1:4100`): your browser could send it the sign-in token.
- Allowed npm packages can run install scripts inside the sandbox, and can be malicious.
- The token appears in your terminal scrollback and in the browser history of the sign-in link.
- It is built for one user on a trusted machine. Do not expose it to a network.

Only run prompts you would be willing to run as code.
