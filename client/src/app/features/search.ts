/** Case-insensitive match of `query` against any of the given texts. */
export function matchesSearch(query: string, ...texts: (string | null | undefined)[]): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) {
    return true;
  }
  return texts.some((text) => text?.toLocaleLowerCase().includes(needle));
}
