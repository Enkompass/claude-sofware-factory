/** Shared behaviour of the route handlers: auth, errors and bounded, validated bodies. */
import type { z } from "zod";
import { checkRequest, sessionToken } from "./auth";
import { HttpError } from "./errors";

export const MAX_BODY_BYTES = 64 * 1024;
/** Same shape the store accepts. */
const SLUG = /^[a-z0-9-]{1,64}$/;

export const errorResponse = (status: number, error: string) => Response.json({ error }, { status });

type Context = { params: Promise<{ slug?: string }> };

export function route(handler: (req: Request, params: { slug: string }) => Promise<Response>) {
  return async (req: Request, context: Context): Promise<Response> => {
    try {
      const url = new URL(req.url);
      // src/proxy.ts checks this too; repeated so a matcher mistake cannot open the API.
      const verdict = checkRequest(
        { method: req.method, pathname: url.pathname, search: url.search, headers: req.headers },
        sessionToken(),
      );
      if (verdict.kind !== "allow") {
        return errorResponse(
          verdict.kind === "deny" ? verdict.status : 403,
          verdict.kind === "deny" ? verdict.error : "Forbidden host",
        );
      }
      const { slug } = (await context?.params) ?? {};
      if (slug !== undefined && !SLUG.test(slug)) throw new HttpError(404, "Project not found");
      return await handler(req, { slug: slug ?? "" });
    } catch (error) {
      // Matched by shape: after a dev reload the thrower's HttpError class may differ.
      const status = (error as Partial<HttpError>).status;
      if (typeof status === "number") return errorResponse(status, (error as Error).message);
      console.error(error);
      return errorResponse(500, "Internal error");
    }
  };
}

export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Counted while reading, so a missing or false Content-Length changes nothing.
  const reader = req.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader?.cancel();
      throw new HttpError(413, "Request body is too large");
    }
    chunks.push(part.value);
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Body must be JSON");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `${issue.path.join(".") || "body"}: ${issue.message}`);
  }
  return parsed.data;
}
