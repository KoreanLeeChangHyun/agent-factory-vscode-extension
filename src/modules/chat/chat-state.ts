// The chat panel's saved state moved to the chat-panels feature (refactoring unit E6, 2026-12-02). This path stays for
// protocol/messages.ts, whose recorded import is not changed, and for checks that read the state rules from here.
export * from "../chat-panels/index";
