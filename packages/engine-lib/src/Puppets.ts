/**
 * Puppet state rules shared by the engine and the client (to grey out the
 * button with the reason).
 */

/** The most puppets one country may hold at once. */
export const MAX_PUPPETS = 3;
/** You need this many times the other country's troops... */
export const PUPPET_TROOP_RATIO = 3;
/** ...and this many times its land. */
export const PUPPET_LAND_RATIO = 2;
/** A new puppet's loyalty, out of 100. */
export const PUPPET_START_LOYALTY = 60;

export type PuppetBlocker =
  | "is_human"
  | "already_puppet"
  | "has_puppets"
  | "you_are_puppet"
  | "limit"
  | "too_strong"
  | "too_big"
  | "too_far";

export interface PuppetCheck {
  targetIsHuman: boolean;
  targetHasOverlord: boolean;
  targetHasPuppets: boolean;
  youHaveOverlord: boolean;
  yourPuppets: number;
  yourTroops: number;
  theirTroops: number;
  yourTiles: number;
  theirTiles: number;
  /** Whether you share a border or are fighting each other. */
  inReach: boolean;
}

/** Why `target` can't be made your puppet now, or null if it can. */
export function puppetBlocker(c: PuppetCheck): PuppetBlocker | null {
  if (c.targetIsHuman) return "is_human";
  if (c.targetHasOverlord) return "already_puppet";
  if (c.targetHasPuppets) return "has_puppets";
  if (c.youHaveOverlord) return "you_are_puppet";
  if (c.yourPuppets >= MAX_PUPPETS) return "limit";
  if (c.yourTroops < c.theirTroops * PUPPET_TROOP_RATIO) return "too_strong";
  if (c.yourTiles < c.theirTiles * PUPPET_LAND_RATIO) return "too_big";
  if (!c.inReach) return "too_far";
  return null;
}
