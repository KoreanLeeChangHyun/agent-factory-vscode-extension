/**
 * The conductor session a message explicitly addresses by its fixed number (Human 2026-11-09, message d71424af): "4번에
 * 보내", "4번 세션에게", "A04로", "a4한테". A number counts only with an addressing particle after it, so "4번 문항" or
 * "4번에서" is not an address. A message that names two different sessions is left to the router.
 */
const ADDRESS = /(?:^|[^0-9A-Za-z가-힣])(?:[Aa]0*(\d{1,3})(?![0-9A-Za-z])|(\d{1,3})\s*번(?!째))\s*(?:(?:세션|지휘자)\s*)?(?:에게|한테|께|으로|에|로)(?:도|는|만)?(?![가-힣])/gu;

/** A mention such as "@A04" or "@4" addresses that session without a particle (Human 2026-11-10, message 416c3716). */
const MENTION = /(?:^|\s)@[Aa]?0*(\d{1,3})(?![0-9A-Za-z])/gu;

export function addressedSessionNumber(text: string): string | undefined {
  const numbers = new Set<number>();
  for (const match of text.matchAll(ADDRESS)) numbers.add(Number(match[1] ?? match[2]));
  for (const match of text.matchAll(MENTION)) numbers.add(Number(match[1]));
  if (numbers.size !== 1) return undefined;
  const [number] = numbers;
  return number && number > 0 ? "A" + String(number).padStart(2, "0") : undefined;
}
