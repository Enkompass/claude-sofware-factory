/** Prints the sign-in link and reconciles stale project states as soon as the server boots. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { sessionToken } = await import("@/lib/server/auth");
  const { getFactory } = await import("@/lib/server/factory");
  sessionToken();
  await getFactory();
}
