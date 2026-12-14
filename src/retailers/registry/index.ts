/** Registry lookups over the static definitions. Pure; imports only the definitions. */

import type { RetailerCapability, RetailerDefinition } from "../types";
import { RETAILER_DEFINITIONS } from "./definitions";

const byId = new Map(RETAILER_DEFINITIONS.map((def) => [def.id, def]));

export const listRetailers = (): readonly RetailerDefinition[] => RETAILER_DEFINITIONS;

export const getRetailer = (id: string): RetailerDefinition | undefined => byId.get(id);

export const hasCapability = (def: Pick<RetailerDefinition, "capabilities">, capability: RetailerCapability): boolean => def.capabilities.includes(capability);

/** Retailers that are switched on AND can be used for the given operation. */
export function enabledRetailers(operation: "discovery" | "detail" | "any" = "any"): RetailerDefinition[] {
  return RETAILER_DEFINITIONS.filter((def) => def.enabled && (operation === "any" || (operation === "discovery" ? def.discoveryEnabled : def.detailEnabled)));
}

const normalizeHost = (host: string): string => host.toLowerCase().replace(/^www\./, "");

/** Finds a retailer from a hostname (exact or subdomain match on the registered domain). */
export function findRetailerByHostname(hostname: string | null | undefined): RetailerDefinition | undefined {
  if (!hostname) return undefined;

  const host = normalizeHost(hostname);

  return RETAILER_DEFINITIONS.find((def) => def.domain !== null && (host === def.domain || host.endsWith(`.${def.domain}`)));
}

/** Finds a retailer from a marketplace slug / display name as stored in the database (best effort, case-insensitive). */
export function findRetailerByName(name: string | null | undefined): RetailerDefinition | undefined {
  if (!name) return undefined;

  const key = name.trim().toLowerCase();

  return RETAILER_DEFINITIONS.find((def) => def.id === key || def.marketplaceSlug === key || def.displayName.toLowerCase() === key);
}

/** Retailers belonging to the same corporate group count as ONE independent source for evidence. */
const GROUPS: Record<string, string> = { senheng: "senheng-group", senq: "senheng-group" };

export const retailerGroup = (id: string): string => GROUPS[id] ?? id;
