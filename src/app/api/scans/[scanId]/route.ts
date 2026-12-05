import { scanApiDeps } from "@/lib/scanApi";
import { handleDeleteScan } from "@/lib/scansHandler";

export async function DELETE(request: Request, ctx: { params: Promise<{ scanId: string }> }) {
  return handleDeleteScan(request, (await ctx.params).scanId, scanApiDeps);
}
