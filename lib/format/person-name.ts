/**
 * People are listed by surname, then first name, the way a Czech class register is (X-034).
 * `fullName` reads "titles first last titles", so sorting it put every student in first-name
 * order; core-api sends the parts beside it (`name` on every user), and they are what is sorted on.
 */
export interface PersonNameParts {
  firstName?: string | null;
  lastName?: string | null;
}

/** "Novák Jan" for sorting; the full name as given where core-api disclosed no parts. */
export function surnameFirst(fullName: string, name?: PersonNameParts | null): string {
  const last = name?.lastName?.trim() ?? "";
  const first = name?.firstName?.trim() ?? "";
  if (last === "") return fullName.trim();
  return first === "" ? last : `${last} ${first}`;
}

const collator = new Intl.Collator("cs", { sensitivity: "base", numeric: true });

/** Czech alphabetical order: Č after C, Ch after H, Ř after R, accents otherwise ignored. */
export function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}
