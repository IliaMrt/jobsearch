import type { AtsTarget, PollResult } from "./base.js";
import { htmlListing } from "./base.js";

const LINK = /\/job\/\d+/i;

export async function fetch(target: AtsTarget): Promise<PollResult> {
  return htmlListing(target, LINK);
}