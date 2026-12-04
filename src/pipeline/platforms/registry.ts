import type { PlatformAdapter } from "./types.ts";
import { clankerV5 } from "./clanker.ts";
import { bankrDoppler, feelcashDoppler } from "./bankr.ts";
import { basestonk } from "./basestonk.ts";
import { sento } from "./sento.ts";

// o1 Exchange (o1.ts) is built and reviewed but not indexed: founder, 2026-12-04, "Let's not add O1 yet because it's a big exchange".
// Every launch-platform adapter keldrin indexes (docs/ECOSYSTEM_INTEGRATIONS.md). Adding one is a reviewed code change.
export const ADAPTERS: Record<string, PlatformAdapter> = { "clanker:v5": clankerV5, "bankr:doppler": bankrDoppler, "basestonk:launchers": basestonk, "feelcash:doppler": feelcashDoppler, "sento:launchpad": sento };
