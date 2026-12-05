import { scanApiDeps } from "@/lib/scanApi";
import { handleUpdateActionItem } from "@/lib/scansHandler";

export async function PATCH(request: Request, ctx: { params: Promise<{ itemId: string }> }) {
  return handleUpdateActionItem(request, (await ctx.params).itemId, scanApiDeps);
}
