/** Conductor (refactoring unit E10, protocol split): the conductor queue board's feed entries. */

export interface ConductorFeedEntry {
  readonly id: number;
  readonly chatId: string;
  readonly kind: "chat" | "state" | "ops";
  readonly key: string;
  readonly version: number;
  readonly payload: Record<string, unknown>;
  readonly eventSeq: number;
  readonly eventAt: number;
  readonly appliedAt: number;
}

/** What the owner window shows of one open conductor chat's owners beyond its flow records. */
export interface ConductorOwnerMarks {
  readonly chatId: string;
  /** The chat's own primary session, which cannot be closed. */
  readonly primaryAgentId?: string;
  /** Owners another owner named while a limit held them back, until they run again. */
  readonly mentioned: readonly string[];
  readonly reservations: readonly { readonly owner: string; readonly dueAt: string; readonly note?: string; readonly importance?: string }[];
  /** Owners whose conversation is being compacted now. */
  readonly compacting?: readonly string[];
  /** The model each owner chose for itself, by session agent ID; an owner without one keeps the model it last ran with. */
  readonly sessionModels?: Readonly<Record<string, { readonly model?: string; readonly reasoningEffort?: string;
    readonly helpers?: Readonly<Partial<Record<"work" | "workLight", { readonly model: string; readonly reasoningEffort?: string }>>> }>>;
  /** The chat's own Development and Fix helper models, which an owner without its own choice uses (Human 2026-11-19, message 35750b1b). */
  readonly helperDefaults?: Readonly<Partial<Record<"work" | "workLight", { readonly model: string; readonly reasoningEffort?: string }>>>;
  /** The models the owner window may offer, from the detected providers; each owner offers only its own provider's. */
  readonly models?: readonly string[];
}
