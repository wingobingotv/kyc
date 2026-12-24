import { forTenant, type App } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import { Prisma } from "../gen/client.js";
import type { OfficerContext } from "./calls.js";

/** What providers count and bill. */
export const UNITS = ["LLM_INPUT_TOKENS", "LLM_CACHED_TOKENS", "LLM_OUTPUT_TOKENS", "TTS_CHARACTERS", "STT_SECONDS"] as const;
export interface UsageItem { provider: string; model: string; unit: (typeof UNITS)[number]; amount: number }

/** Totals of the call so far. A repeated or late message can only confirm them, never count anything twice. */
export async function saveUsage(app: App, { call, tenant }: OfficerContext, items: UsageItem[]): Promise<void> {
  await forTenant(app, tenant.id, async (tx) => {
    for (const i of items) {
      await tx.$executeRaw(Prisma.sql`insert into usage_records (id, tenant_id, case_id, call_id, provider, model, unit, amount, created_at)
        values (${uuid()}::uuid, ${tenant.id}::uuid, ${call.caseId}::uuid, ${call.id}::uuid, ${i.provider}, ${i.model}, ${i.unit}, ${i.amount}, ${app.now()})
        on conflict (call_id, provider, model, unit) do update set amount = greatest(usage_records.amount, excluded.amount)`);
    }
  });
}
