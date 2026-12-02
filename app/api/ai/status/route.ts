import { mockEnabled, providerStatus } from "@/lib/ai/providers";
import { errorResponse, requireUser } from "@/lib/server/auth";

/** GET /api/ai/status: which free providers are configured (never the keys themselves). */
export async function GET(req: Request) {
  try {
    await requireUser(req);
    return Response.json({ providers: providerStatus().map(({ label, configured, model, env }) => ({ label, configured, model, env })), mock: mockEnabled() });
  } catch (err) {
    return errorResponse(err);
  }
}
