import assert from "node:assert/strict";
import {
  evaluateWorkOrderDag,
  detectDepartmentLoop,
} from "../../src/lib/workflow/work-orders";

function emit(id: string, status: "PASS" | "FAIL", actual: string) {
  console.log(`RESULT_JSON:${JSON.stringify({ id, status, actual })}`);
}

async function runCase(id: string, fn: () => Promise<string>) {
  try {
    const actual = await fn();
    emit(id, "PASS", actual);
    return true;
  } catch (err) {
    emit(id, "FAIL", err instanceof Error ? err.message : String(err));
    return false;
  }
}

async function main() {
  let failed = 0;

  const ok1 = await runCase("EXT03-01", async () => {
    const dag = await evaluateWorkOrderDag([
      { id: "prep", status: "COMPLETED", required: true, dependsOn: [] },
      { id: "drain", status: "PENDING", required: true, dependsOn: ["prep"] },
      { id: "patch", status: "PENDING", required: true, dependsOn: ["drain"] },
      { id: "paint", status: "READY", required: false, dependsOn: [] },
    ]);
    assert.equal(dag.hasCycle, false);
    assert.equal(dag.canCloseParentReport, false);
    assert.equal(dag.states.find((s) => s.id === "drain")?.derivedStatus, "READY");
    assert.equal(dag.states.find((s) => s.id === "patch")?.derivedStatus, "BLOCKED");
    assert.equal(dag.states.find((s) => s.id === "paint")?.derivedStatus, "READY");
    return `hasCycle=false, drain=READY (auto-unlocked), patch=BLOCKED, paint=READY, canCloseParentReport=false.`;
  });
  if (!ok1) failed++;

  const ok2 = await runCase("EXT03-02", async () => {
    const cycle = await evaluateWorkOrderDag([
      { id: "a", status: "PENDING", required: true, dependsOn: ["b"] },
      { id: "b", status: "PENDING", required: true, dependsOn: ["a"] },
    ]);
    assert.equal(cycle.hasCycle, true);
    assert.equal(cycle.canCloseParentReport, false);
    return `circular dependency a<->b detected (hasCycle=true, canCloseParentReport=false).`;
  });
  if (!ok2) failed++;

  const ok3 = await runCase("EXT03-03", async () => {
    const dag = await evaluateWorkOrderDag([
      { id: "valve", status: "COMPLETED", required: true, dependsOn: [] },
      { id: "asphalt", status: "COMPLETED", required: true, dependsOn: ["valve"] },
      { id: "signage", status: "PENDING", required: false, dependsOn: [] },
    ]);
    assert.equal(dag.hasCycle, false);
    assert.equal(dag.canCloseParentReport, true);
    return `all required work orders COMPLETED => canCloseParentReport=true (optional signage pending allowed).`;
  });
  if (!ok3) failed++;

  const ok4 = await runCase("EXT03-04", async () => {
    const loop = await detectDepartmentLoop({
      history: [{ fromDepartmentId: "D001", toDepartmentId: "D002", hadMeaningfulWork: false }],
      proposedToDepartmentId: "D001",
      currentDepartmentId: "D002",
      currentHasMeaningfulWork: false,
    });
    assert.equal(loop.loopDetected, true);
    assert.equal(loop.suggestedAction, "STOP_AND_ESCALATE_SENIOR");
    return `D001->D002->D001 zero-progress transfer flagged (loopDetected=true, action=${loop.suggestedAction}).`;
  });
  if (!ok4) failed++;

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("EXT03 FAILED:", err);
  process.exit(1);
});
