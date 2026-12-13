export type Counter = (text: string) => number

/** Fast local approximation, explicitly separate from the optional cl100k tokenizer. */
export const estimateTokens: Counter = (text) => {
  let cost = 0
  for (const ch of text) cost += ch <= '\x7F' ? 1 : 6
  return Math.ceil(cost / 4)
}
export function truncate(text: string, amount: number, count: Counter, tail = false): string {
  if (!text || amount <= 0) return ''
  if (count(text) <= amount) return text
  const chars = [...text]
  let lo = 0,
    hi = chars.length
  let result = ''
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const piece = tail ? chars.slice(chars.length - mid).join('') : chars.slice(0, mid).join('')
    if (count(piece) <= amount) {
      result = piece
      lo = mid + 1
    } else hi = mid - 1
  }
  return result
}

export async function cl100kCounter(): Promise<Counter> {
  const [{ Tiktoken }, { default: ranks }] = await Promise.all([
    import('js-tiktoken/lite'),
    import('js-tiktoken/ranks/cl100k_base'),
  ])
  const encoder = new Tiktoken(ranks)
  // Manuscripts are arbitrary prose, not tokenizer control sequences.
  return (text) => encoder.encode(text, [], []).length
}
