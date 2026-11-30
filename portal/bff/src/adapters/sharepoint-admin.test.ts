// The app an assessment may use to read the SharePoint admin site (T-0988).
import { describe, expect, it } from "vitest";
import type { CredentialRecord, CredentialStoreRow } from "../routes/credentials.js";
import { purposeAwareCredentials } from "./credential-purpose.test-helper.js";
import { sharePointAdminBlock } from "./workers.js";

function operatorStore(overrides: Partial<CredentialRecord>): Pick<CredentialStoreRow, "getCredential"> {
  return {
    async getCredential(tenantId, purpose = "reader") {
      if (purpose !== "operator") return undefined;
      return {
        id: "c-operator",
        tenantId,
        authMethod: "certificate-thumbprint",
        clientId: "operator-app",
        secretRef: "thumbprint://OPERATOR",
        thumbprint: "OPERATOR",
        environment: "commercial",
        expiresOn: null,
        lastValidated: null,
        purpose: "operator",
        createdAt: "",
        updatedAt: "",
        ...overrides,
      };
    },
  };
}

describe("sharePointAdminBlock (T-0988)", () => {
  it("names the tenant's operator app and its certificate", async () => {
    expect(await sharePointAdminBlock(purposeAwareCredentials(), "t-a", "reader-app")).toEqual({
      ClientId: "operator-app",
      CertificateThumbprint: "ABC",
    });
  });

  it("asks for the operator credential, never the reader one", async () => {
    const purposes: (string | undefined)[] = [];
    const store: Pick<CredentialStoreRow, "getCredential"> = {
      async getCredential(_tenantId, purpose) {
        purposes.push(purpose);
        return undefined;
      },
    };
    expect(await sharePointAdminBlock(store, "t-a", "reader-app")).toBeUndefined();
    expect(purposes).toEqual(["operator"]);
  });

  it("is absent for a tenant that has not opted in to write access", async () => {
    const credentials = purposeAwareCredentials(["t-a"], { operator: false });
    expect(await sharePointAdminBlock(credentials, "t-a", "reader-app")).toBeUndefined();
  });

  it("is absent when the operator credential is a secret: secret material does not travel in a run context", async () => {
    for (const authMethod of ["client-secret", "certificate-pfx"]) {
      expect(await sharePointAdminBlock(operatorStore({ authMethod }), "t-a", "reader-app")).toBeUndefined();
    }
  });

  it("is absent without a thumbprint", async () => {
    expect(await sharePointAdminBlock(operatorStore({ thumbprint: null }), "t-a", "reader-app")).toBeUndefined();
  });

  it("is absent when it is the app the run already signs in with", async () => {
    expect(await sharePointAdminBlock(operatorStore({}), "t-a", "operator-app")).toBeUndefined();
  });

  it("accepts the older 'certificate' method name", async () => {
    expect(await sharePointAdminBlock(operatorStore({ authMethod: "certificate" }), "t-a", "reader-app")).toEqual({
      ClientId: "operator-app",
      CertificateThumbprint: "OPERATOR",
    });
  });
});
