import type { App, Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import type { MailKind } from "../email/render.js";

/** Asking twice for the same occasion sends one message: the unique key decides, not the caller. */
export async function queueNotification(app: App, tx: Tx, c: { id: string; tenantId: string }, kind: MailKind, occasion: string): Promise<void> {
  await tx.notification.createMany({
    data: [{ id: uuid(), tenantId: c.tenantId, caseId: c.id, kind, dedupeKey: `${c.id}:${kind}:${occasion}`, nextAttemptAt: app.now() }],
    skipDuplicates: true,
  });
}
