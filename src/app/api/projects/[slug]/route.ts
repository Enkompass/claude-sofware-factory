import { HttpError } from "@/lib/server/errors";
import { getFactory } from "@/lib/server/factory";
import { route } from "@/lib/server/http";

export const GET = route(async (_req, { slug }) => {
  const { store } = await getFactory();
  const project = await store.get(slug);
  if (!project) throw new HttpError(404, "Project not found");
  return Response.json({ project });
});

export const DELETE = route(async (_req, { slug }) => {
  const { orchestrator } = await getFactory();
  await orchestrator.remove(slug);
  return Response.json({ ok: true });
});
