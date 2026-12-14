/**
 * Points and percentage formatting (D-012). Brief §9: "One date format, one relative-time format,
 * one points/percentage format -- shared helpers." Points appear on nearly every ReCodEx screen,
 * and the failure mode of not sharing this is subtle: two screens rounding a score differently
 * makes the same solution look like two different results.
 */

/**
 * `7/10`, or just `7` where there is no maximum to compare against. Bonus points are rendered
 * separately by the caller rather than folded in here -- the legacy UI shows them as a distinct
 * annotation, and silently adding them to the total would misrepresent what was awarded for the
 * solution itself.
 */
export function formatPoints(actual: number, max?: number | null): string {
  const shown = String(roundPoints(actual));
  return max === null || max === undefined ? shown : `${shown}/${max}`;
}

/**
 * Points a person types in -- an override, a bonus, a shadow assignment's -- may carry three
 * decimal places (core-api stores them as `DECIMAL(9,3)`; a seminar grades in eighths), so a sum
 * of them is rounded back to thousandths before it is shown: `0.1 + 0.2` is not a number a teacher
 * typed.
 */
export function roundPoints(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Whether core-api will accept this as typed-in points: finite, at most three decimal places. */
export function isValidPoints(value: number): boolean {
  return (
    Number.isFinite(value) &&
    Math.abs(value) < 1_000_000 &&
    Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6
  );
}

/**
 * What a points field holds: `null` when empty, `NaN` when it is not a number. A decimal comma is
 * read as a point, because that is how a Czech teacher writes 18,75.
 */
export function parsePointsInput(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return null;
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/**
 * `?/10` -- the points of a solution nobody has marked yet.
 *
 * **A number would be a claim.** A data-only submission carries whatever the pipeline worked out,
 * which for an exercise nobody grades automatically is not an answer to "how many points is this
 * worth" -- and the operator watched a row say "10/10" next to "waiting to be marked". The
 * question mark is the honest value for a number that does not exist yet.
 */
export function formatPointsUnknown(max?: number | null): string {
  return max === null || max === undefined ? "?" : `?/${max}`;
}

/**
 * A ratio in [0, 1] as a whole-number percentage.
 *
 * Rounds **down**, deliberately. Rounding to nearest would let a solution that passed 99.6% of a
 * test suite display as "100%", which in a grading tool reads as "everything passed" and is the
 * one number a student is most likely to challenge. Values outside [0, 1] are clamped rather than
 * trusted: `score` comes from the evaluation pipeline, and a malformed one should not render as
 * "-300%".
 */
export function formatPercent(score: number): string {
  const clamped = Math.min(1, Math.max(0, score));
  return `${Math.floor(clamped * 100)}%`;
}
