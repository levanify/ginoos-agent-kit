export interface Saved {
  readonly name: string
  readonly text: string
}
export function filesInGuide(guide: string): readonly Saved[] {
  return [...guide.matchAll(/[Ss]ave this as `([\w.-]+)`[^\n]*\n\n```\w*\n([\s\S]*?)\n```/g)].map(
    ([, name = '', text = '']) => ({ name, text: `${text}\n` }),
  )
}
