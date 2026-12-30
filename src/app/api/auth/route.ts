import { COOKIE, sameToken, sessionToken } from "@/lib/server/auth";
import { errorResponse, route } from "@/lib/server/http";

export const GET = route(async (req) => {
  const token = sessionToken();
  if (!sameToken(new URL(req.url).searchParams.get("token"), token)) return errorResponse(401, "Invalid token");
  return new Response(null, {
    status: 303,
    headers: {
      location: "/",
      "set-cookie": `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
});
