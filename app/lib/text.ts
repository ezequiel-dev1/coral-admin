/** Display-only capitalization of each word ("tacos de pescado" -> "Tacos De Pescado"). Stored values are unchanged. */
export function capitalize(name: string): string {
  return name.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toLocaleUpperCase("es-MX"));
}
