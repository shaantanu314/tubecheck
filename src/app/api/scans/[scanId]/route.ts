import { scanApiDeps } from "@/lib/scanApi";
import { handleDeleteScan, handleSetDeepAudit } from "@/lib/scansHandler";

export async function DELETE(request: Request, ctx: { params: Promise<{ scanId: string }> }) {
  return handleDeleteScan(request, (await ctx.params).scanId, scanApiDeps);
}

export async function PATCH(request: Request, ctx: { params: Promise<{ scanId: string }> }) {
  return handleSetDeepAudit(request, (await ctx.params).scanId, scanApiDeps);
}
