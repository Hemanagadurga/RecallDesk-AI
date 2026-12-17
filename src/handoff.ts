export async function copyHandoffSummary(text: string, writeText: (value: string) => Promise<void>) {
  if (!text.trim()) throw new Error('There is no handoff summary to copy.')
  await writeText(text)
}
