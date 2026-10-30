/** Provider evidence for one image; prose is never image evidence. */
export interface GeneratedImage {
  readonly id: string;
  readonly phase: "generating" | "ready" | "failed";
  readonly src?: string;
  /** Binds a display acknowledgement to these exact bytes. */
  readonly digest?: string;
}

export type ImageDelivery = "pending" | "displayed" | "failed";
