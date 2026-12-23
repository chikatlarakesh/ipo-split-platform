/** A registered member. `friends` is a directed "close friends" list (stored as given). */
export interface Person {
  id: string;
  name: string;
  friends: string[];
}

/**
 * One PAN account = one possible IPO application (one lottery draw).
 * No PAN number is stored anywhere: only a label such as "Rakesh" or "Rakesh's sister".
 * `controllerId` is the investor who brings this PAN and settles money for it.
 * `isSelf` is true for the investor's own account, false for relation accounts.
 */
export interface PanAccount {
  id: string;
  label: string;
  controllerId: string;
  isSelf: boolean;
  /** Is this PAN available to apply for THIS IPO? */
  available: boolean;
}

/** A fixed number of splits an investor wants. Earlier in the list (or lower requestedAt) = higher priority. */
export interface SplitRequest {
  personId: string;
  splits: number;
  requestedAt?: number;
}

export type ShortagePolicy = "ROUND_ROBIN" | "FCFS" | "PROPORTIONAL";

export interface PaymentLimits {
  maxPaisePerDay: number;
  maxTransactionsPerDay: number;
}

export interface EngineInput {
  /** Splits per lot (= slots per application). Default product setting is 4. */
  splitsPerApp: number;
  people: Person[];
  pans: PanAccount[];
  requests: SplitRequest[];
  /** Whole-lot cost in integer paise. Defaults to `splitsPerApp` (i.e. 1 paisa per split) if omitted. */
  lotPaise?: number;
  /** Used only when demand beyond the PAN guarantee exceeds the remaining capacity. */
  shortagePolicy?: ShortagePolicy;
  limits?: Partial<PaymentLimits>;
  /**
   * Most distinct people allowed in one group (default: splitsPerApp + 1, e.g. 5 for 4 splits).
   * Groups may be added instead of growing a group past this.
   */
  maxPeoplePerGroup?: number;
}

export interface AllocationRow {
  personId: string;
  requested: number;
  /** min(requested, splitsPerApp × available PANs controlled) */
  guaranteed: number;
  allocated: number;
  waitlisted: number;
}

export interface Transfer {
  fromId: string;
  toId: string;
  amountPaise: number;
}

export interface GroupApp {
  panId: string;
  controllerId: string;
  /** Person ids, one per slot, sorted by id. Distinct unless the result has `repeatedSlots`. */
  slots: string[];
  slotAmountsPaise: number[];
}

export interface GroupResult {
  id: string;
  leaderId: string;
  apps: GroupApp[];
  members: { personId: string; splits: number }[];
}

export interface MatchingResult {
  status: "DRAFT";
  splitsPerApp: number;
  totals: {
    requestedSplits: number;
    allocatedSplits: number;
    waitlistedSplits: number;
    capacitySlots: number;
    activeApps: number;
    inactiveApps: number;
    /** More PANs needed to serve the waitlist (0 when nobody is waiting). */
    morePansNeeded: number;
  };
  allocation: AllocationRow[];
  groups: GroupResult[];
  /** The people-per-group limit used, and whether it had to be relaxed (then a note explains why). */
  groupPeopleLimit: { limit: number; relaxed: boolean };
  inactivePanIds: string[];
  contributions: { personId: string; splits: number; amountPaise: number }[];
  settlement: {
    balancesPaise: { personId: string; netPaise: number }[];
    transfers: Transfer[];
    limitViolations: string[];
  };
  notes: string[];
  /**
   * True when fewer investors than splits-per-lot exist, so lots could not have all-different people and a
   * person may hold more than one slot in the same lot.
   */
  repeatedSlots?: boolean;
  /** True once an admin has edited the arrangement by hand (swaps, leader changes). */
  edited?: boolean;
}
