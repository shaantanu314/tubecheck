import { scanApiDeps } from "@/lib/scanApi";
import { handleRemoveChannel } from "@/lib/scansHandler";

export async function DELETE(request: Request, ctx: { params: Promise<{ channelId: string }> }) {
  return handleRemoveChannel(request, (await ctx.params).channelId, scanApiDeps);
}
