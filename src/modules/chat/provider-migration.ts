import { PROVIDER_MIGRATION_MARKER } from "../../common/request-envelope";
/**
 * The background turn that lets a session moved to another provider read its recorded conversation right away
 * (Human request 2026-11-10, message 171d5b20). The chat shows the session's answer, not this request.
 */
export { PROVIDER_MIGRATION_MARKER };

export function providerMigrationMessage(model: string): string {
  return `${PROVIDER_MIGRATION_MARKER}
${JSON.stringify({ model })}
This conversation now runs on a new provider session. Read the recorded conversation as the runtime instructs, then answer with one short sentence for the user: that the conversation now runs on ${model} and how many recorded turns you read. Do not change files or start other work.`;
}
