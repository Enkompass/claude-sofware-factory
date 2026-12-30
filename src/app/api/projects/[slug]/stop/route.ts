import { getFactory } from "@/lib/server/factory";
import { route } from "@/lib/server/http";

export const POST = route(async (_req, { slug }) => {
  const { orchestrator } = await getFactory();
  await orchestrator.stop(slug);
  return Response.json({ ok: true });
});
