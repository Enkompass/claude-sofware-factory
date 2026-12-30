import { getFactory } from "@/lib/server/factory";
import { readBody, route } from "@/lib/server/http";
import { startRunSchema } from "@/lib/server/schemas";

export const POST = route(async (req, { slug }) => {
  const body = await readBody(req, startRunSchema);
  const { orchestrator } = await getFactory();
  return Response.json(await orchestrator.startRun(slug, body), { status: 202 });
});
