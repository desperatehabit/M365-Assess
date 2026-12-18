// Vendor-neutral RMM & Network Source Adapter interfaces (EPIC-045 §6.1, EPIC-047 §11.1).
//
// Vendor HTTP calls live exclusively inside concrete adapter implementations.
// Built-in stubs validate connection metadata and support fixture injection in tests,
// allowing live NinjaOne, ConnectWise Automate, and Auvik adapters to plug in without
// changing database tables, routes, or UI components.
import type {
  DeviceFactKind,
  DeviceFactStatus,
  DeviceKind,
  DevicePlatform,
  DeviceSourceKind,
  RmmConnectionRecord,
  RmmVendor,
} from "@m365-assess/contracts/fleet-devices";

export interface ExternalOrganisation {
  readonly externalOrgId: string;
  readonly externalOrgName: string;
  readonly domainHint?: string | null;
}

export interface ExternalDevicePayload {
  readonly externalId: string;
  readonly externalName?: string | null;
  readonly kind: DeviceKind;
  readonly platform: DevicePlatform;
  readonly hostname: string;
  readonly serial?: string | null;
  readonly macAddress?: string | null;
  readonly osName?: string | null;
  readonly osVersion?: string | null;
  readonly vendor?: string | null;
  readonly model?: string | null;
  readonly ipAddress?: string | null;
  readonly lastSeenAt?: string | null;
}

export interface ExternalDeviceFactPayload {
  readonly factKind: DeviceFactKind;
  readonly checkId?: string | null;
  readonly status: DeviceFactStatus;
  readonly summary: string;
  readonly currentValue?: string | null;
  readonly recommendedValue?: string | null;
  readonly observedAt: string;
  readonly expiresAt?: string | null;
  readonly raw?: Record<string, unknown>;
}

export interface ExternalScriptSummary {
  readonly externalScriptId: string;
  readonly name: string;
  readonly description?: string | null;
}

export interface AdapterTestResult {
  readonly ok: boolean;
  readonly message: string;
  readonly capabilities: readonly string[];
}

export interface RmmVendorAdapter {
  readonly vendor: RmmVendor;
  readonly source: DeviceSourceKind;
  readonly supportsEndpoints: boolean;
  readonly supportsNetwork: boolean;
  readonly supportsScriptDispatch: boolean;
  test(connection: RmmConnectionRecord): Promise<AdapterTestResult>;
  listOrganisations(connection: RmmConnectionRecord): Promise<readonly ExternalOrganisation[]>;
  listDevices(
    connection: RmmConnectionRecord,
    externalOrgId: string,
    since?: string,
  ): Promise<readonly ExternalDevicePayload[]>;
  getDeviceFacts(
    connection: RmmConnectionRecord,
    externalDeviceId: string,
  ): Promise<readonly ExternalDeviceFactPayload[]>;
  listScripts?(connection: RmmConnectionRecord): Promise<readonly ExternalScriptSummary[]>;
  runScript?(
    connection: RmmConnectionRecord,
    externalDeviceId: string,
    externalScriptId: string,
    params: Record<string, unknown>,
  ): Promise<{ runRef: string }>;
  getScriptResult?(
    connection: RmmConnectionRecord,
    runRef: string,
  ): Promise<{ state: "queued" | "running" | "succeeded" | "failed"; output: string }>;
}

export interface NetworkSourceAdapter {
  readonly vendor: RmmVendor;
  readonly source: DeviceSourceKind;
  test(connection: RmmConnectionRecord): Promise<AdapterTestResult>;
  listSites(connection: RmmConnectionRecord): Promise<readonly ExternalOrganisation[]>;
  listNetworkDevices(
    connection: RmmConnectionRecord,
    externalSiteId: string,
  ): Promise<readonly ExternalDevicePayload[]>;
  getNetworkFacts(
    connection: RmmConnectionRecord,
    externalDeviceId: string,
  ): Promise<readonly ExternalDeviceFactPayload[]>;
}

function validateBaseUrl(baseUrl: string): string | null {
  try {
    parseRmmBaseUrl(baseUrl);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "baseUrl is not a valid URL";
  }
}

function createStubVendorAdapter(options: {
  vendor: RmmVendor;
  source: DeviceSourceKind;
  supportsEndpoints: boolean;
  supportsNetwork: boolean;
  supportsScriptDispatch: boolean;
  label: string;
}): RmmVendorAdapter {
  const capabilities: string[] = [];
  if (options.supportsEndpoints) capabilities.push("endpoints");
  if (options.supportsNetwork) capabilities.push("network");
  if (options.supportsScriptDispatch) capabilities.push("script-dispatch");

  return {
    vendor: options.vendor,
    source: options.source,
    supportsEndpoints: options.supportsEndpoints,
    supportsNetwork: options.supportsNetwork,
    supportsScriptDispatch: options.supportsScriptDispatch,
    async test(connection) {
      const urlErr = validateBaseUrl(connection.baseUrl);
      if (urlErr) {
        return { ok: false, message: urlErr, capabilities };
      }
      if (!isOwnRmmSecretRef(connection)) {
        return {
          ok: false,
          message: "connection credential reference is outside this connection's namespace; re-enter the credential",
          capabilities,
        };
      }
      return {
        ok: true,
        message: `${options.label} adapter configured (${connection.baseUrl}); live API sync ready once vendor credentials are bound.`,
        capabilities,
      };
    },
    async listOrganisations() {
      return [];
    },
    async listDevices() {
      return [];
    },
    async getDeviceFacts() {
      return [];
    },
  };
}

import type { CredentialStore } from "../../credentials/store.js";
import {
  createAutomateAdapter,
  createAuvikAdapter,
  createNinjaOneAdapter,
  type HttpFetchFn,
} from "./vendor-adapters.js";
import { isOwnRmmSecretRef, parseRmmBaseUrl } from "./rmm-secrets.js";

export interface FleetAdapterRegistry {
  get(vendor: RmmVendor): RmmVendorAdapter | undefined;
  list(): readonly RmmVendorAdapter[];
}

export interface LiveAdapterRegistryOptions {
  readonly credentialStore?: CredentialStore;
  readonly fetchFn?: HttpFetchFn;
  readonly now?: () => string;
}

export function createDefaultAdapterRegistry(
  overrides?: Partial<Record<RmmVendor, RmmVendorAdapter>>,
  liveOptions?: LiveAdapterRegistryOptions,
): FleetAdapterRegistry {
  const credentialStore = liveOptions?.credentialStore;
  const map = new Map<RmmVendor, RmmVendorAdapter>([
    [
      "ninjaone",
      overrides?.ninjaone ??
        (credentialStore
          ? createNinjaOneAdapter({ credentialStore, fetchFn: liveOptions?.fetchFn, now: liveOptions?.now })
          : createStubVendorAdapter({
              vendor: "ninjaone",
              source: "ninjaone",
              supportsEndpoints: true,
              supportsNetwork: true,
              supportsScriptDispatch: true,
              label: "NinjaOne",
            })),
    ],
    [
      "automate",
      overrides?.automate ??
        (credentialStore
          ? createAutomateAdapter({ credentialStore, fetchFn: liveOptions?.fetchFn, now: liveOptions?.now })
          : createStubVendorAdapter({
              vendor: "automate",
              source: "automate",
              supportsEndpoints: true,
              supportsNetwork: false,
              supportsScriptDispatch: true,
              label: "ConnectWise Automate",
            })),
    ],
    [
      "auvik",
      overrides?.auvik ??
        (credentialStore
          ? createAuvikAdapter({ credentialStore, fetchFn: liveOptions?.fetchFn, now: liveOptions?.now })
          : createStubVendorAdapter({
              vendor: "auvik",
              source: "auvik",
              supportsEndpoints: false,
              supportsNetwork: true,
              supportsScriptDispatch: false,
              label: "Auvik",
            })),
    ],
  ]);

  return {
    get(vendor) {
      return map.get(vendor);
    },
    list() {
      return [...map.values()];
    },
  };
}
