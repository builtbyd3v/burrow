import { isAuthed } from "@/lib/auth";
import { ZONE } from "@/lib/repo";
import { loadTandem, respond } from "@/lib/tandem";
import { CORE_CONTAINERS } from "@/lib/types";

export const dynamic = "force-dynamic";

// Literal NEXT_PUBLIC_* reads, as in app/ui/views.tsx, so the build inlines the deployed hosts.
const config = {
  minidev: process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net",
  dev: process.env.NEXT_PUBLIC_DEV_HOST || "dev.tailnet.ts.net",
  zone: ZONE,
  coreContainers: CORE_CONTAINERS,
};

// Trusted files shipped by the deploy rsync at control-center/tandem/, read per request.
export async function GET() {
  return respond({ authed: await isAuthed(), config, load: loadTandem });
}
