import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  softKey,
  canonicalKey,
  descriptionFingerprint,
  canonicalizeUrl,
} from "./keys.js";

describe("softKey", () => {
  it("normalizes company and title", () => {
    assert.equal(softKey("Acme GmbH", "Backend Node.js"), "acmegmbh|backendnodejs");
  });

  it("returns empty when missing parts", () => {
    assert.equal(softKey("", "Title"), "");
    assert.equal(softKey("Co", ""), "");
  });
});

describe("canonicalKey", () => {
  it("uses external id when present", () => {
    assert.equal(
      canonicalKey({
        company: "Acme",
        title: "Dev",
        externalId: "123",
        source: "greenhouse",
      }),
      "ext|greenhouse|123",
    );
  });

  it("uses DE-REMOTE bucket for strong remote", () => {
    const key = canonicalKey({
      company: "Acme",
      title: "Backend",
      location: "Berlin",
      workMode: "remote",
      remoteStrengthValue: "strong",
    });
    assert.ok(key.includes("DE-REMOTE"));
  });
});

describe("descriptionFingerprint", () => {
  it("empty for short text", () => {
    assert.equal(descriptionFingerprint("short"), "");
  });

  it("stable for same description", () => {
    const text = "x".repeat(120);
    const a = descriptionFingerprint(text);
    const b = descriptionFingerprint(text);
    assert.equal(a, b);
    assert.equal(a.length, 20);
  });
});

describe("canonicalizeUrl", () => {
  it("strips linkedin tracking", () => {
    const { canonical, externalId } = canonicalizeUrl(
      "https://www.linkedin.com/jobs/view/4461109789/?refId=abc",
      "linkedin",
    );
    assert.equal(externalId, "4461109789");
    assert.ok(canonical.endsWith("/jobs/view/4461109789"));
    assert.ok(!canonical.includes("refId"));
  });

  it("extracts greenhouse job id", () => {
    const { externalId } = canonicalizeUrl(
      "https://boards.greenhouse.io/acme/jobs/12345?gh_jid=12345",
      "greenhouse",
    );
    assert.equal(externalId, "12345");
  });
});