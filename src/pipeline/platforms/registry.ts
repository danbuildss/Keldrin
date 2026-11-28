import type { PlatformAdapter } from "./types.ts";
import { clankerV5 } from "./clanker.ts";
import { bankrDoppler } from "./bankr.ts";

// Every launch-platform adapter keldrin indexes (docs/ECOSYSTEM_INTEGRATIONS.md). Adding one is a reviewed code change.
export const ADAPTERS: Record<string, PlatformAdapter> = { "clanker:v5": clankerV5, "bankr:doppler": bankrDoppler };
