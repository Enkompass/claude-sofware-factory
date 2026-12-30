import { HttpError } from "@/lib/server/errors";
import { getFactory } from "@/lib/server/factory";
import { route } from "@/lib/server/http";
import { eventStream } from "@/lib/server/sse";

export const GET = route(async (req, { slug }) => {
  const { store, log } = await getFactory();
  if (!(await store.get(slug))) throw new HttpError(404, "Project not found");
  return eventStream(log, slug, req);
});
