/**
 * The order a group's assignments are read in: by first deadline, the order they were set, and by
 * name where two share a deadline. Names compare numerically, so "Seminář 2" comes before
 * "Seminář 10".
 */
export function compareAssignments(
  a: { firstDeadline: number; name: string },
  b: { firstDeadline: number; name: string },
  locale: string,
): number {
  return (
    a.firstDeadline - b.firstDeadline || a.name.localeCompare(b.name, locale, { numeric: true })
  );
}
