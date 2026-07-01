// Seal a trace so it can be proven untampered. With auditing on, every span is
// linked into a SHA-256 chain; the snapshot is then signed with Ed25519. Anyone
// with the public key can verify it, and any edit breaks the proof.
// Run: node examples/06-signed-snapshot.mjs

import {
  createGlasshouse,
  generateSigningKeyPair,
  verifySnapshotSignature,
} from "../dist/index.js";

const gh = createGlasshouse({ audit: true });

await gh.observe("plan", () => {}, { kind: "agent", agentId: "orchestrator" });
await gh.observe("verify", () => {}, { kind: "verification", agentId: "tribunal" });

const audit = await gh.verifyAudit();
console.log("Audit chain entries:", gh.auditTrail().length);
console.log("Audit chain valid:", audit.valid);

const { publicKey, privateKey } = await generateSigningKeyPair();
const sealed = await gh.sealedSnapshot(undefined, privateKey, publicKey);
console.log("Snapshot signed with:", sealed.algorithm);
console.log("Signature verifies:", await verifySnapshotSignature(sealed));

// Tamper with the sealed snapshot and watch verification fail.
const tampered = { ...sealed, snapshot: { ...sealed.snapshot, spanCount: 99 } };
console.log("Tampered snapshot verifies:", await verifySnapshotSignature(tampered));
