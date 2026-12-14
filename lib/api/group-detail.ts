import "server-only";

import { cache } from "react";

import { localizedDescription, localizedName, type LocalizedText } from "@/lib/i18n-text/localized";
import { isGradedByPerson } from "@/lib/grading/queue";
import { compareAssignments } from "@/lib/status/assignment-order";
import { parseExamLockType, type ExamLockType } from "@/lib/status/exam";
import { isDataOnly } from "@/lib/status/exercise-validation";
import {
  isStudentVisible,
  studentStanding,
  type Standing,
  type StandingItem,
} from "@/lib/status/student-standing";

import { ApiError, apiGet, apiPost } from "./client";
import type { SolutionListPayload } from "./assignment-solutions";
import { apiRead, pageRead } from "./read";
import { getMyGroupStats, type GroupStudentStats } from "./groups";
import { getMyWork } from "./my-work";
import { compareNames, surnameFirst, type PersonNameParts } from "@/lib/format/person-name";

/**
 * One group, as its own screen needs it (S-005, S-006, S-007).
 *
 * Member **names** are resolved with one batched `POST /v1/users/list` over the id arrays in
 * `privateData`, rather than with `GET /v1/groups/{id}/members`. That endpoint exists and returns
 * ready-made user objects, but core-api marks it `@deprecated` ("Members are listed in group
 * view") and it omits observers entirely -- so it is both the endpoint being retired and the one
 * that answers less. One batched lookup covers all three roles from data the group view already
 * returned.
 */
export interface GroupMember {
  id: string;
  fullName: string;
  /**
   * What they hold **here**, where they hold anything; otherwise the role they inherit.
   *
   * One row per person, not per role. Somebody can be an administrator by inheritance *and* a
   * supervisor named on this group -- core-api reports them in both sets, and listing them twice
   * said less than saying it once with both facts attached.
   */
  role: "admin" | "supervisor" | "observer";
  /**
   * They also administer this group because they administer something above it.
   *
   * core-api inherits group-admin membership down the whole subtree (`Group::getAdminIdsInternal`
   * walks the parent chain) and reports the two sets separately: `privateData.admins` includes the
   * inherited ones, `primaryAdminsIds` does not. Supervisors and observers never inherit.
   */
  inheritedAdmin: boolean;
  /**
   * They hold a membership on this group itself -- which is what makes it editable here.
   *
   * Removing works only on a direct row: `actionRemoveMember` looks it up with
   * `Group::getMembershipOfUser`, which skips inherited ones, and answers *"The user is not a
   * member of the group"* when there is none. Setting a role, by contrast, **creates** a direct
   * membership beside the inherited one -- which is the whole point, and how a colleague who
   * administers a parent gets this course into their own "My teaching".
   */
  direct: boolean;
}

export interface GroupRef {
  id: string;
  name: string;
}

/**
 * One descendant of the group being shown, with what the page needs to nest it.
 *
 * `GET /v1/groups/{id}/subgroups` returns the **whole subtree**, so the flat list has to be put
 * back into a tree before it is rendered -- see `subgroupTree`.
 */
export interface SubgroupRef extends GroupRef {
  parentGroupId: string | null;
  organizational: boolean;
  archived: boolean;
}

/** One locale's name and description, as core-api stores and expects them back. */
export interface GroupText {
  locale: string;
  name: string;
  description: string;
}

export interface GroupDetail {
  id: string;
  name: string;
  /** Every locale core-api holds for this group -- what the settings form edits (S-009). */
  texts: GroupText[];
  /** The course code or similar the deployment keeps beside the name; free-form, often empty. */
  externalId: string;
  /** Markdown, in the reader's locale where it exists. Empty when the group has no description. */
  description: string;
  /** Ancestors, outermost first. */
  path: GroupRef[];
  /** The group this one hangs under. Null only for an instance's root group, which cannot move. */
  parentGroupId: string | null;
  subgroups: SubgroupRef[];
  organizational: boolean;
  public: boolean;
  archived: boolean;
  /** Archived in its own right, as opposed to inheriting it from an archived ancestor (S-009). */
  directlyArchived: boolean;
  exam: boolean;
  publicStats: boolean;
  detaining: boolean;
  /** Percentage (0-1) or absolute points needed to pass; core-api stores one or the other. */
  threshold: number | null;
  pointsLimit: number | null;
  members: GroupMember[];
  studentCount: number | null;
  assignmentCount: number;
  /** Shadow assignments count toward what a course asks of a student, and are listed separately
   *  because nothing about them is submitted. */
  shadowAssignmentCount: number;
  /** The reader's own standing, when they study here. */
  myStats: GroupStudentStats | null;
  /** Ids of the group's students, when this reader may see them -- the exam roster is built from these. */
  studentIds: string[];
  /** The exam this group is currently running or about to (S-008). Null when none is set. */
  examTerm: ExamTerm | null;
  /** Exams that have been recorded, newest last. core-api only records one once a student locks in. */
  exams: ExamTerm[];
  /** core-api's own answer to what this reader may do (brief §3.4) -- never re-derived from roles. */
  can: Record<string, boolean>;
}

export interface ExamTerm {
  /** Absent on the group's own current period -- core-api records an exam entity only on the first lock. */
  id: number | null;
  begin: number;
  end: number;
  lockType: ExamLockType | null;
}

interface GroupPayload {
  id: string;
  externalId?: string | null;
  localizedTexts?: LocalizedText[];
  organizational?: boolean;
  public?: boolean;
  archived?: boolean;
  directlyArchived?: boolean;
  exam?: boolean;
  parentGroupId?: string | null;
  parentGroupsIds?: string[];
  childGroups?: string[];
  /** Administrators named on this group itself -- see `GroupMember.inherited`. */
  primaryAdminsIds?: string[];
  privateData?: {
    admins?: string[];
    supervisors?: string[];
    observers?: string[];
    students?: string[];
    assignments?: string[];
    publicStats?: boolean;
    detaining?: boolean;
    threshold?: number | null;
    pointsLimit?: number | null;
    examBegin?: number | null;
    examEnd?: number | null;
    examLockType?: string | null;
    exams?: { id: number; begin: number; end: number; type?: string | null }[];
  };
  permissionHints?: Record<string, boolean>;
}

// Raw on purpose: an ancestor is fetched through here too, and that call tolerates its own
// failure -- a `catch` around a refusal interrupt would swallow it (F-030). The group this page
// is about goes through `pageRead` at its own call site instead.
const fetchGroup = cache(async function fetchGroup(groupId: string): Promise<GroupPayload> {
  return apiGet<GroupPayload>("/v1/groups/{id}", { pathParams: { id: groupId } });
});

export const getGroupDetail = cache(async function getGroupDetail(
  groupId: string,
  locale: string,
): Promise<GroupDetail> {
  const group = await pageRead(fetchGroup(groupId));
  // `shadowAssignments` is in the response and missing from the generated types -- read from the
  // spec, which does not describe it, rather than from the payload, which carries it.
  const priv = group.privateData as
    (NonNullable<typeof group.privateData> & { shadowAssignments?: string[] }) | undefined;

  // **One row per person, not per role.** core-api reports somebody who administers a parent *and*
  // supervises this group in both sets, and listing them twice said less than one row carrying both
  // facts. The direct role wins where there is one, because that is the one this screen can edit.
  const directAdmins = new Set(group.primaryAdminsIds ?? []);
  const supervisors = new Set(priv?.supervisors ?? []);
  const observers = new Set(priv?.observers ?? []);
  const memberIds = [
    ...new Set([...directAdmins, ...supervisors, ...observers, ...(priv?.admins ?? [])]),
  ];
  const roleOf = (id: string): GroupMember["role"] =>
    directAdmins.has(id)
      ? "admin"
      : supervisors.has(id)
        ? "supervisor"
        : observers.has(id)
          ? "observer"
          : "admin"; // inherited administrator, and nothing held here

  const [ancestors, subgroups, people, statsByGroup] = await Promise.all([
    // Named one by one rather than from the group list: an ancestor can be a group this reader is
    // not a member of, which `/v1/groups` need not have returned. `fetchGroup` is memoized, so an
    // ancestor also shown elsewhere on the page costs nothing extra.
    Promise.all((group.parentGroupsIds ?? []).map((id) => fetchGroup(id).catch(() => null))),
    group.childGroups?.length
      ? apiRead<GroupPayload[]>("/v1/groups/{id}/subgroups", { pathParams: { id: groupId } })
      : Promise.resolve([]),
    memberIds.length > 0
      ? apiPost<{ id: string; fullName: string }[]>("/v1/users/list", { ids: memberIds })
      : Promise.resolve([]),
    getMyGroupStats(),
  ]);

  const names = new Map(people.map((person) => [person.id, person.fullName]));

  // **Who administers this group from above, read off the ancestors rather than subtracted here.**
  // `privateData.admins` is direct *and* inherited together and `primaryAdminsIds` is direct only,
  // so "in the first and not the second" finds somebody who inherits and holds nothing here -- and
  // silently misses somebody who inherits *and* was also named here, because the direct row puts
  // them in both. That is exactly the state the operator landed in by setting a colleague back to
  // Správce to undo a role: a direct administrator who also inherits one, told they would lose
  // their access when they would lose nothing of the sort. Each ancestor's own direct
  // administrators, unioned, answers the question whatever is held here. An ancestor the reader
  // may not fetch contributes nothing, so this can only under-report, never invent.
  const inheritedAdmins = new Set(
    ancestors.flatMap((ancestor) => ancestor?.primaryAdminsIds ?? []),
  );

  return {
    id: group.id,
    name: localizedName(group.localizedTexts, locale),
    texts: (group.localizedTexts ?? []).map((text) => ({
      locale: text.locale,
      name: text.name ?? "",
      description: text.description ?? "",
    })),
    externalId: group.externalId ?? "",
    description: localizedDescription(group.localizedTexts, locale),
    path: ancestors
      .filter((ancestor): ancestor is GroupPayload => ancestor !== null)
      .map((ancestor) => ({
        id: ancestor.id,
        name: localizedName(ancestor.localizedTexts, locale),
      })),
    subgroups: subgroups.map((subgroup) => ({
      id: subgroup.id,
      name: localizedName(subgroup.localizedTexts, locale),
      parentGroupId: subgroup.parentGroupId ?? null,
      organizational: subgroup.organizational ?? false,
      archived: subgroup.archived ?? false,
    })),
    parentGroupId: group.parentGroupId ?? null,
    organizational: group.organizational ?? false,
    public: group.public ?? false,
    archived: group.archived ?? false,
    directlyArchived: group.directlyArchived ?? false,
    exam: group.exam ?? false,
    publicStats: priv?.publicStats ?? false,
    detaining: priv?.detaining ?? false,
    threshold: priv?.threshold ?? null,
    pointsLimit: priv?.pointsLimit ?? null,
    members: memberIds.map((id) => ({
      id,
      // A name core-api declined to disclose is not a reason to drop the person: that they hold
      // the role is the fact this list is about.
      fullName: names.get(id) ?? "",
      role: roleOf(id),
      inheritedAdmin: inheritedAdmins.has(id),
      direct: directAdmins.has(id) || supervisors.has(id) || observers.has(id),
    })),
    studentCount: priv?.students?.length ?? null,
    assignmentCount: priv?.assignments?.length ?? 0,
    shadowAssignmentCount: priv?.shadowAssignments?.length ?? 0,
    myStats: statsByGroup.get(groupId) ?? null,
    studentIds: priv?.students ?? [],
    examTerm:
      priv?.examBegin && priv?.examEnd
        ? {
            id: null,
            begin: priv.examBegin,
            end: priv.examEnd,
            lockType: parseExamLockType(priv.examLockType),
          }
        : null,
    exams: [...(priv?.exams ?? [])]
      .sort((a, b) => a.end - b.end || a.begin - b.begin)
      .map((exam) => ({
        id: exam.id,
        begin: exam.begin,
        end: exam.end,
        lockType: parseExamLockType(exam.type),
      })),
    can: group.permissionHints ?? {},
  };
});

/**
 * The groups this one could be moved under (S-009), the legacy app's own filter
 * (`getPossibleParentsOfGroup`): anything the reader may add a subgroup to, except this group
 * itself and its own descendants -- moving a group under its own child would make the hierarchy a
 * loop, which core-api refuses anyway (`checkRelocate`).
 *
 * Archived groups are absent because `/v1/groups` omits them unless asked, which is the right
 * answer here for a second reason: an archived group is immutable, so it is no place to move
 * anything into.
 */
export async function getRelocationTargets(groupId: string, locale: string): Promise<GroupRef[]> {
  const groups = await apiRead<GroupPayload[]>("/v1/groups");

  return groups
    .filter(
      (candidate) =>
        candidate.id !== groupId &&
        candidate.permissionHints?.addSubgroup === true &&
        !(candidate.parentGroupsIds ?? []).includes(groupId),
    )
    .map((candidate) => ({
      id: candidate.id,
      name: [
        ...(candidate.parentGroupsIds ?? [])
          .map((id) => groups.find((group) => group.id === id))
          .filter((group): group is GroupPayload => group !== undefined)
          .map((group) => localizedName(group.localizedTexts, locale)),
        localizedName(candidate.localizedTexts, locale),
      ].join(" / "),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

/**
 * The group's assignments, with the reader's own standing on each where they study here (S-006).
 *
 * The filter is applied server-side and lives in the URL, so "the open ones" is a shareable link
 * and no assignment the reader filtered out is shipped to the browser. `submitted` means "I have
 * an evaluated solution", which is the only sense the stats row can answer -- see Q-012 for the
 * case it cannot distinguish.
 */
export type AssignmentFilter = "all" | "open" | "closed" | "submitted";

export interface GroupAssignment {
  id: string;
  name: string;
  firstDeadline: number;
  secondDeadline: number | null;
  allowSecondDeadline: boolean;
  maxPoints: number;
  maxPointsSecond: number;
  isBonus: boolean;
  isPublic: boolean;
  /** Unix seconds, or null for "as soon as it is published" -- the other half of visibility. */
  visibleFrom: number | null;
  /** The reader's own result, when they study in this group. */
  stats: {
    status: string | null;
    gained: number | null;
    bonus: number | null;
    total: number;
    accepted: boolean | null;
    bestSolutionId: string | null;
    /** The assignment collects files rather than running code (DEC-141). */
    dataOnly: boolean;
    /** A person graded it -- see `AssignmentProgressInput`. */
    graded: boolean;
    /** A teacher set the points in place of the evaluation's. */
    pointsOverridden: boolean;
  } | null;
}

interface AssignmentPayload {
  id: string;
  runtimeEnvironmentIds?: string[];
  localizedTexts?: LocalizedText[];
  firstDeadline: number;
  secondDeadline: number;
  allowSecondDeadline: boolean;
  maxPointsBeforeFirstDeadline: number;
  maxPointsBeforeSecondDeadline: number;
  isBonus: boolean;
  isPublic: boolean;
  visibleFrom?: number | null;
}

export async function getGroupAssignments(
  groupId: string,
  locale: string,
  filter: AssignmentFilter,
): Promise<GroupAssignment[]> {
  const [assignments, statsByGroup] = await Promise.all([
    apiRead<AssignmentPayload[]>("/v1/groups/{id}/assignments", { pathParams: { id: groupId } }),
    getMyGroupStats(),
  ]);

  const myStats = statsByGroup.get(groupId);
  const statsByAssignment = new Map((myStats?.assignments ?? []).map((row) => [row.id, row]));
  const myWork = myStats ? await getMyWork(groupId) : null;
  const now = Date.now() / 1000;

  return assignments
    .map((assignment) => {
      const stats = statsByAssignment.get(assignment.id);
      const hasSecond = assignment.allowSecondDeadline && assignment.secondDeadline > 0;
      return {
        id: assignment.id,
        name: localizedName(assignment.localizedTexts, locale),
        firstDeadline: assignment.firstDeadline,
        secondDeadline: hasSecond ? assignment.secondDeadline : null,
        allowSecondDeadline: assignment.allowSecondDeadline,
        maxPoints: assignment.maxPointsBeforeFirstDeadline,
        maxPointsSecond: assignment.maxPointsBeforeSecondDeadline,
        isBonus: assignment.isBonus,
        isPublic: assignment.isPublic,
        visibleFrom: assignment.visibleFrom ?? null,
        stats: myStats
          ? {
              status: stats?.status ?? null,
              gained: stats?.points.gained ?? null,
              bonus: stats?.points.bonus ?? null,
              total: stats?.points.total ?? assignment.maxPointsBeforeFirstDeadline,
              accepted: stats?.accepted ?? null,
              bestSolutionId: stats?.bestSolutionId ?? null,
              dataOnly: isDataOnly(assignment.runtimeEnvironmentIds ?? []),
              pointsOverridden: myWork?.overridden.has(assignment.id) ?? false,
              graded:
                myWork?.pointsSet.has(assignment.id) ??
                ((stats?.points.gained ?? 0) > 0 || (stats?.points.bonus ?? 0) !== 0),
            }
          : null,
      };
    })
    .filter((assignment) => {
      const effective = assignment.secondDeadline ?? assignment.firstDeadline;
      switch (filter) {
        case "open":
          return effective > now;
        case "closed":
          return effective <= now;
        case "submitted":
          return assignment.stats?.status != null;
        default:
          return true;
      }
    })
    .sort((a, b) => compareAssignments(a, b, locale));
}

/**
 * The group's roster (S-007): who studies here, by name.
 *
 * `GET /v1/groups/{id}/students/stats` answers with every student's row for a reader who may see
 * group stats, and with only their own row for one who may not -- core-api decides that itself
 * (`GroupsPresenter::actionStats`), so this does not gate on a role. Names come from the same
 * batched `/v1/users/list` the member list uses.
 *
 * Where each student stands is `getGroupStanding` below; this is the plain list the mail control
 * and the shadow assignment's points table pick people from.
 */
export interface GroupStudent {
  id: string;
  fullName: string;
  /** Surname first, what lists of people are sorted on (X-034). */
  sortName: string;
  /** Present only where core-api disclosed the person's private data to this reader (G-011). */
  email: string | null;
}

/**
 * The two reads the roster and the matrix below share, because a Students tab renders both and
 * core-api would otherwise answer the same requests twice.
 *
 * The name lookup is keyed on a **joined id string**, not on the id array: `cache()` compares its
 * arguments by identity, so a freshly built array per caller memoizes nothing.
 */
const fetchStudentStats = cache(async function fetchStudentStats(
  groupId: string,
): Promise<GroupStudentStats[]> {
  return apiRead<GroupStudentStats[]>("/v1/groups/{id}/students/stats", {
    pathParams: { id: groupId },
  });
});

interface StudentPerson {
  fullName: string;
  sortName: string;
  email: string | null;
}

/**
 * `privateData.email` rides along because it costs nothing: this response already carries it
 * wherever the reader may read it, and the address list G-011's mail control needs was being
 * discarded here. core-api decides the disclosure per person, so a null address is an answer --
 * "not disclosed to you" -- rather than a person without an address.
 */
const fetchStudentPeople = cache(async function fetchStudentPeople(
  idKey: string,
): Promise<Map<string, StudentPerson>> {
  const people = await apiPost<
    {
      id: string;
      fullName: string;
      name?: PersonNameParts;
      privateData?: { email?: string };
    }[]
  >("/v1/users/list", { ids: idKey.split(",") });
  return new Map(
    people.map((person) => [
      person.id,
      {
        fullName: person.fullName,
        sortName: surnameFirst(person.fullName, person.name),
        email: person.privateData?.email ?? null,
      },
    ]),
  );
});

const studentIdKey = (stats: GroupStudentStats[]) =>
  [...new Set(stats.map((row) => row.userId))].sort().join(",");

export async function getGroupStudents(groupId: string): Promise<GroupStudent[]> {
  const stats = await fetchStudentStats(groupId);
  if (stats.length === 0) return [];

  const people = await fetchStudentPeople(studentIdKey(stats));

  return stats
    .map((row) => ({
      id: row.userId,
      fullName: people.get(row.userId)?.fullName ?? "",
      sortName: people.get(row.userId)?.sortName ?? "",
      email: people.get(row.userId)?.email ?? null,
    }))
    .sort((a, b) => compareNames(a.sortName, b.sortName));
}

interface ShadowListPayload {
  id: string;
  localizedTexts?: LocalizedText[];
  maxPoints: number;
  isBonus: boolean;
  isPublic: boolean;
}

/** What `studentStanding` needs to know about the group's work, from the two list payloads. */
function standingItems(
  assignments: AssignmentPayload[],
  shadows: ShadowListPayload[],
  nowSeconds: number,
): { assignments: Map<string, StandingItem>; shadows: Map<string, StandingItem> } {
  return {
    assignments: new Map(
      assignments.map((assignment) => [
        assignment.id,
        {
          maxPoints: assignment.maxPointsBeforeFirstDeadline,
          isBonus: assignment.isBonus,
          visible: isStudentVisible(
            { isPublic: assignment.isPublic, visibleFrom: assignment.visibleFrom ?? null },
            nowSeconds,
          ),
        },
      ]),
    ),
    shadows: new Map(
      shadows.map((shadow) => [
        shadow.id,
        { maxPoints: shadow.maxPoints, isBonus: shadow.isBonus, visible: shadow.isPublic },
      ]),
    ),
  };
}

const fetchGroupAssignmentList = cache(async function fetchGroupAssignmentList(
  groupId: string,
): Promise<AssignmentPayload[]> {
  return apiRead<AssignmentPayload[]>("/v1/groups/{id}/assignments", {
    pathParams: { id: groupId },
  });
});

const fetchGroupShadowList = cache(async function fetchGroupShadowList(
  groupId: string,
): Promise<ShadowListPayload[]> {
  return apiRead<ShadowListPayload[]>("/v1/groups/{id}/shadow-assignments", {
    pathParams: { id: groupId },
  });
});

interface SolverPayload {
  assignmentId: string;
  solverId: string;
  lastAttemptIndex: number;
}

/** Answers 403 to a reader without `viewStats`, so only asked on that hint. */
const fetchGroupSolvers = cache(async function fetchGroupSolvers(
  groupId: string,
): Promise<SolverPayload[]> {
  return apiRead<SolverPayload[]>("/v1/assignment-solvers", { query: { groupId } });
});

/**
 * Which assignments each student's **best** solution has been graded on by a person -- the grading
 * queue's own definition (DEC-163), so "Hodnoceno" here and "next ungraded" there cannot disagree.
 *
 * No endpoint answers this for a group, so it is one `/solutions` read per visible assignment. A
 * refusal means the reader may not read others' solutions, and is an answer: the column is left
 * out rather than the tab refused.
 */
const fetchGradedBest = cache(async function fetchGradedBest(
  assignmentKey: string,
): Promise<Map<string, Set<string>> | null> {
  const ids = assignmentKey === "" ? [] : assignmentKey.split(",");
  let lists: { assignmentId: string; solutions: SolutionListPayload[] }[];
  try {
    lists = await Promise.all(
      ids.map(async (assignmentId) => ({
        assignmentId,
        solutions: await apiGet<SolutionListPayload[]>("/v1/exercise-assignments/{id}/solutions", {
          pathParams: { id: assignmentId },
        }),
      })),
    );
  } catch (error) {
    if (error instanceof ApiError && error.httpStatus === 403) return null;
    throw error;
  }

  const graded = new Map<string, Set<string>>();
  for (const { assignmentId, solutions } of lists) {
    for (const solution of solutions) {
      const decided = isGradedByPerson({
        overridden: solution.overriddenPoints,
        bonus: solution.bonusPoints,
        reviewClosedAt: solution.review?.closedAt ?? null,
      });
      if (!solution.isBestSolution || !decided) continue;
      const mine = graded.get(solution.authorId) ?? new Set<string>();
      mine.add(assignmentId);
      graded.set(solution.authorId, mine);
    }
  }
  return graded;
});

function attemptsByStudent(solvers: SolverPayload[]): Map<string, Set<string>> {
  const attempted = new Map<string, Set<string>>();
  for (const solver of solvers) {
    if (solver.lastAttemptIndex <= 0) continue;
    const mine = attempted.get(solver.solverId) ?? new Set<string>();
    mine.add(solver.assignmentId);
    attempted.set(solver.solverId, mine);
  }
  return attempted;
}

/**
 * The roster with where each student stands (S-007, X-032), computed by `studentStanding` from
 * the student's side rather than taken from core-api's totals -- see that module for why.
 *
 * `Odevzdáno` needs `/assignment-solvers` and `Hodnoceno` the assignments' solutions, and both are
 * staff reads: a student reading the roster gets submissions approximated from their best solution
 * and no graded count.
 */
export interface GroupStanding extends GroupStudent, Standing {}

export async function getGroupStanding(
  groupId: string,
  locale: string,
  { viewStats }: { viewStats: boolean },
): Promise<GroupStanding[]> {
  const [stats, group, assignments, shadows, solvers] = await Promise.all([
    fetchStudentStats(groupId),
    getGroupDetail(groupId, locale),
    fetchGroupAssignmentList(groupId),
    fetchGroupShadowList(groupId),
    viewStats ? fetchGroupSolvers(groupId) : Promise.resolve(null),
  ]);
  if (stats.length === 0) return [];

  const items = standingItems(assignments, shadows, Date.now() / 1000);
  const visibleAssignments = assignments
    .filter((assignment) => items.assignments.get(assignment.id)?.visible)
    .map((assignment) => assignment.id)
    .sort()
    .join(",");
  const [people, graded] = await Promise.all([
    fetchStudentPeople(studentIdKey(stats)),
    viewStats ? fetchGradedBest(visibleAssignments) : Promise.resolve(null),
  ]);
  const attempted = solvers ? attemptsByStudent(solvers) : null;

  return stats
    .map((row) => ({
      id: row.userId,
      fullName: people.get(row.userId)?.fullName ?? "",
      sortName: people.get(row.userId)?.sortName ?? "",
      email: people.get(row.userId)?.email ?? null,
      ...studentStanding({
        stats: row,
        ...items,
        threshold: group.threshold,
        pointsLimit: group.pointsLimit,
        attempted: attempted ? (attempted.get(row.userId) ?? new Set()) : null,
        graded: graded ? (graded.get(row.userId) ?? new Set()) : null,
      }),
    }))
    .sort((a, b) => compareNames(a.sortName, b.sortName));
}

/**
 * The points matrix (T-006): every student against every assignment, one cell each.
 *
 * S-007's roster answers "how is this person doing overall" and deliberately stopped there; this
 * answers "who has not done which piece of work", which a teacher reads down the columns rather
 * than across the rows. **The cells come out of the same response** --
 * `/v1/groups/{id}/students/stats` already carries a row per student with a nested entry per
 * assignment -- and that read, the lists and the batched name lookup are memoized with the
 * roster's, so a Students tab showing both pays for none of them twice.
 *
 * **Shadow assignments are columns too** (X-032, superseding DEC-079 here): a course built on
 * them had no way to see who was graded on which, and the filter lets a reader look at one kind
 * alone. **Hidden work is shown and not counted** -- a teacher grades it ahead of time, so the
 * column is useful, but the row total is the student's own standing (DEC-165), once per filter.
 *
 * **A cell distinguishes "never submitted" from "everything failed", which the stats alone cannot.**
 * A student whose every attempt died in the pipeline has `status: null` and no `bestSolutionId`,
 * exactly like a student who never started -- and a matrix that calls those the same thing is the
 * complaint Q-012 records about the dashboard. `/v1/assignment-solvers?groupId=` answers it for the
 * whole group in **one** call (`assignmentId` takes precedence when both are given, so the group
 * form is the batched one), which is the only reason this distinction is affordable here.
 */
export type PointsFilter = "all" | "standard" | "shadow";

export const POINTS_FILTERS: PointsFilter[] = ["all", "standard", "shadow"];

export interface PointsMatrixCell {
  gained: number | null;
  /** Given or taken on top of `gained`; it is in the row total, so the cell shows it too. */
  bonus: number;
  total: number;
  /** core-api's four-value job state, or null when there is no valid best solution. */
  status: string | null;
  bestSolutionId: string | null;
  /** Attempts core-api counted, which is what tells "never started" from "every attempt failed". */
  attempts: number;
}

export interface PointsMatrixRow {
  userId: string;
  fullName: string;
  totals: Record<PointsFilter, { gained: number; total: number }>;
  cells: Record<string, PointsMatrixCell>;
  /** Shadow points by shadow assignment id; null where none were awarded. */
  shadowCells: Record<string, number | null>;
}

export interface PointsMatrixColumn {
  id: string;
  kind: "assignment" | "shadow";
  name: string;
  maxPoints: number;
  isBonus: boolean;
  /** Not visible to students, so left out of every total. */
  hidden: boolean;
}

export interface PointsMatrix {
  columns: PointsMatrixColumn[];
  rows: PointsMatrixRow[];
}

export async function getGroupPointsMatrix(groupId: string, locale: string): Promise<PointsMatrix> {
  const [stats, assignments, shadows, solvers] = await Promise.all([
    fetchStudentStats(groupId),
    fetchGroupAssignmentList(groupId),
    fetchGroupShadowList(groupId),
    fetchGroupSolvers(groupId),
  ]);
  if (stats.length === 0) return { columns: [], rows: [] };

  const attempts = new Map(
    solvers.map((solver) => [`${solver.solverId}:${solver.assignmentId}`, solver.lastAttemptIndex]),
  );
  const items = standingItems(assignments, shadows, Date.now() / 1000);
  const byName = (a: PointsMatrixColumn, b: PointsMatrixColumn) =>
    a.name.localeCompare(b.name, locale, { numeric: true });

  const people = await fetchStudentPeople(studentIdKey(stats));

  const columns: PointsMatrixColumn[] = [
    ...assignments
      .map((assignment) => ({
        name: localizedName(assignment.localizedTexts, locale),
        firstDeadline: assignment.firstDeadline,
        assignment,
      }))
      .sort((a, b) => compareAssignments(a, b, locale))
      .map(({ name, assignment }) => ({
        id: assignment.id,
        kind: "assignment" as const,
        name,
        maxPoints: assignment.maxPointsBeforeFirstDeadline,
        isBonus: assignment.isBonus,
        hidden: !items.assignments.get(assignment.id)?.visible,
      })),
    ...shadows
      .map((shadow) => ({
        id: shadow.id,
        kind: "shadow" as const,
        name: localizedName(shadow.localizedTexts, locale),
        maxPoints: shadow.maxPoints,
        isBonus: shadow.isBonus,
        hidden: !shadow.isPublic,
      }))
      .sort(byName),
  ];

  const none = new Map<string, StandingItem>();
  const totalOf = (row: GroupStudentStats, kinds: typeof items) => {
    const standing = studentStanding({
      stats: row,
      ...kinds,
      threshold: null,
      pointsLimit: null,
      attempted: null,
      graded: null,
    });
    return { gained: standing.gained, total: standing.total };
  };

  const rows = stats
    .map((row) => ({
      userId: row.userId,
      fullName: people.get(row.userId)?.fullName ?? "",
      totals: {
        all: totalOf(row, items),
        standard: totalOf(row, { assignments: items.assignments, shadows: none }),
        shadow: totalOf(row, { assignments: none, shadows: items.shadows }),
      },
      cells: Object.fromEntries(
        row.assignments.map((entry) => [
          entry.id,
          {
            gained: entry.points.gained,
            bonus: entry.points.bonus ?? 0,
            total: entry.points.total,
            status: entry.status,
            bestSolutionId: entry.bestSolutionId,
            attempts: attempts.get(`${row.userId}:${entry.id}`) ?? 0,
          },
        ]),
      ),
      shadowCells: Object.fromEntries(
        row.shadowAssignments.map((entry) => [entry.id, entry.points.gained]),
      ),
    }))
    .sort((a, b) =>
      compareNames(people.get(a.userId)?.sortName ?? "", people.get(b.userId)?.sortName ?? ""),
    );

  return { columns, rows };
}

/**
 * The same matrix as a file (T-007), which is the one thing this app builds for a reader to take
 * somewhere else.
 *
 * Three differences from what the screen shows, and each is because a spreadsheet is not a table
 * on a page. **Every column is in it, the hidden ones marked**: there is no filter to apply to a
 * file, and its total is the student's own standing (DEC-165), so a header has to say which
 * columns that total leaves out. **Emails ride along** where core-api discloses them, because
 * matching a row to a person in another system is the reason to export at all; they cost no extra
 * request, being in the same `/v1/users/list` response the names come from. And **bonus points
 * stay visible** as `8+2` rather than being summed away, which is the legacy export's own notation.
 *
 * Raw `apiGet`/`apiPost` rather than `apiRead`: this is read by a Route Handler, where `forbidden()`
 * and friends are not answers a caller can read (`read.ts`'s own rule). The handler maps
 * `ApiError` to a status instead.
 */
export interface PointsExportColumn {
  id: string;
  name: string;
  maxPoints: number;
  hidden: boolean;
}

export interface PointsExportRow {
  fullName: string;
  sortName: string;
  /** Present only where core-api disclosed the person's private data to this reader. */
  email: string | null;
  gained: number;
  total: number;
  cells: Record<string, { gained: number | null; bonus: number | null }>;
  shadowCells: Record<string, number | null>;
}

export interface PointsExport {
  groupName: string;
  columns: PointsExportColumn[];
  shadowColumns: PointsExportColumn[];
  rows: PointsExportRow[];
}

export async function getGroupPointsExport(groupId: string, locale: string): Promise<PointsExport> {
  const [group, stats, assignments, shadows] = await Promise.all([
    apiGet<GroupPayload>("/v1/groups/{id}", { pathParams: { id: groupId } }),
    apiGet<GroupStudentStats[]>("/v1/groups/{id}/students/stats", { pathParams: { id: groupId } }),
    apiGet<AssignmentPayload[]>("/v1/groups/{id}/assignments", { pathParams: { id: groupId } }),
    apiGet<ShadowListPayload[]>("/v1/groups/{id}/shadow-assignments", {
      pathParams: { id: groupId },
    }),
  ]);

  const groupName = localizedName(group.localizedTexts, locale);
  const items = standingItems(assignments, shadows, Date.now() / 1000);
  const byName = (a: PointsExportColumn, b: PointsExportColumn) =>
    a.name.localeCompare(b.name, locale, { numeric: true });

  const columns = assignments
    .map((assignment) => ({
      name: localizedName(assignment.localizedTexts, locale),
      firstDeadline: assignment.firstDeadline,
      assignment,
    }))
    .sort((a, b) => compareAssignments(a, b, locale))
    .map(({ name, assignment }) => ({
      id: assignment.id,
      name,
      maxPoints: assignment.maxPointsBeforeFirstDeadline,
      hidden: !items.assignments.get(assignment.id)?.visible,
    }));
  const shadowColumns = shadows
    .map((shadow) => ({
      id: shadow.id,
      name: localizedName(shadow.localizedTexts, locale),
      maxPoints: shadow.maxPoints,
      hidden: !shadow.isPublic,
    }))
    .sort(byName);

  if (stats.length === 0) return { groupName, columns, shadowColumns, rows: [] };

  const people = await apiPost<
    {
      id: string;
      fullName: string;
      name?: PersonNameParts;
      privateData?: { email?: string };
    }[]
  >("/v1/users/list", { ids: [...new Set(stats.map((row) => row.userId))] });
  const byId = new Map(people.map((person) => [person.id, person]));

  const rows = stats
    .map((row) => {
      const standing = studentStanding({
        stats: row,
        ...items,
        threshold: null,
        pointsLimit: null,
        attempted: null,
        graded: null,
      });
      const person = byId.get(row.userId);
      return {
        fullName: person?.fullName ?? "",
        sortName: person ? surnameFirst(person.fullName, person.name) : "",
        email: person?.privateData?.email ?? null,
        gained: standing.gained,
        total: standing.total,
        cells: Object.fromEntries(
          row.assignments.map((entry) => [
            entry.id,
            { gained: entry.points.gained, bonus: entry.points.bonus },
          ]),
        ),
        shadowCells: Object.fromEntries(
          row.shadowAssignments.map((entry) => [entry.id, entry.points.gained]),
        ),
      };
    })
    .sort((a, b) => compareNames(a.sortName, b.sortName));

  return { groupName, columns, shadowColumns, rows };
}

export interface GroupAttribute {
  id: string;
  service: string;
  key: string;
  value: string;
}

/**
 * External attributes an outside system (e.g. SIS) has attached to this group (G-012).
 * Returns an empty array when none exist or when the reader may not see them (403), so the
 * section is simply absent rather than erroring.
 */
export async function getGroupAttributes(groupId: string): Promise<GroupAttribute[]> {
  try {
    return await apiGet<GroupAttribute[]>("/v1/group-attributes/{groupId}", {
      pathParams: { groupId },
    });
  } catch (error) {
    if (error instanceof ApiError && (error.httpStatus === 403 || error.httpStatus === 404))
      return [];
    throw error;
  }
}
