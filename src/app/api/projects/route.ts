import { getFactory } from "@/lib/server/factory";
import { readBody, route } from "@/lib/server/http";
import { createProjectSchema } from "@/lib/server/schemas";

export const GET = route(async () => {
  const { store } = await getFactory();
  const projects = await store.list();
  return Response.json({ projects: projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
});

export const POST = route(async (req) => {
  const body = await readBody(req, createProjectSchema);
  const { orchestrator } = await getFactory();
  return Response.json(await orchestrator.create(body), { status: 201 });
});
