import * as z from "zod/mini";

import { isValidPoints } from "../format/points";

/**
 * A teacher's own verdict on a solution: the points they award instead of the ones the pipeline
 * computed, plus a bonus on top (G-001).
 *
 * Both fields are core-api's, and both are nullable for different reasons. `overriddenPoints` is
 * *absent* rather than zero when there is no override -- the solution then scores whatever it
 * scored -- and core-api reads an empty value as "clear the override" and refuses anything that is
 * neither empty nor a number with at most three decimal places. `bonusPoints` is always a number and may be negative: it is a
 * deduction as often as a reward.
 *
 * The maximum is not restated here. The legacy form caps its "full points" shortcut at the
 * assignment's maximum, which this app reproduces in the control that offers it, but core-api
 * itself accepts an override above the maximum -- and a teacher awarding more than an assignment is
 * nominally worth is a thing they are allowed to mean.
 */
export const solutionPointsSchema = z.object({
  overriddenPoints: z.nullable(z.number().check(z.refine(isValidPoints))),
  bonusPoints: z.number().check(z.refine(isValidPoints)),
});

export type SolutionPointsValues = z.infer<typeof solutionPointsSchema>;
