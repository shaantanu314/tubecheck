import { scanApiDeps } from "@/lib/scanApi";
import { handleSaveScan } from "@/lib/scansHandler";

export async function POST(request: Request) {
  return handleSaveScan(request, scanApiDeps);
}
