import { HttpError } from "@/lib/server/errors";
import { getFactory } from "@/lib/server/factory";
import { route } from "@/lib/server/http";

export const GET = route(async (req, { slug }) => {
  const { store } = await getFactory();
  if (!(await store.get(slug))) throw new HttpError(404, "Project not found");
  const path = new URL(req.url).searchParams.get("path");
  if (path === null) return Response.json({ tree: await store.tree(slug) });
  try {
    return Response.json({ path, ...(await store.readFile(slug, path)) });
  } catch {
    // Missing and escaping paths look the same to the caller.
    throw new HttpError(404, "File not found");
  }
});
