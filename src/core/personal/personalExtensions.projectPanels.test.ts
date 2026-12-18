import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isProjectPanelSliceOf,
  projectPanelShownId,
  projectPanelSlice,
  projectRunbookPanelShownId,
  projectRunbookPanelSlice,
} from "@shared/projectPanels";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disposeRuntimes, harness, PANEL } from "../../../tests/helpers/personalExtensionsHarness";
import { PersonalExtensions } from "./personalExtensions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(disposeRuntimes);

describe("PersonalExtensions keeps a project's panels' saved data", () => {
  // The approved plan for panels from a project's .infinitary folder (docs/project-files.md,
  // "Panels"): removing a repository clears the saved data of every panel it brings, standalone
  // or listed by its runbooks, and no other repository's or the captain's own; while the panels
  // switch is off, the off list names each project panel with its project.
  it("clears one repository's project panels' slices only, and names project panels on the off list", async () => {
    const h = await harness();
    const root = join(h.workspaceDir, "..", "project-panels");
    const place = (folder: string) => {
      const dir = join(root, folder);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "manifest.json"),
        JSON.stringify({ title: "Deploys", storage: { kv: { maxBytes: 4096 } } }),
      );
      writeFileSync(join(dir, "panel.tsx"), PANEL);
      return dir;
    };
    const harbour = { id: "harbour-project", name: "Harbour" };
    const lighthouse = { id: "lighthouse-project", name: "Lighthouse" };
    const grants = { within: { storage: { kv: { maxBytes: 4096 } } } };
    const standaloneId = projectPanelShownId("harbour", "deploys");
    const listedId = projectRunbookPanelShownId("harbour", "release", "panels/deploys") ?? "";
    const otherId = projectPanelShownId("lighthouse", "deploys");
    const panels = [
      {
        id: standaloneId,
        slice: projectPanelSlice("harbour", "deploys"),
        dir: place("harbour-deploys"),
        runbook: harbour,
        grants,
        project: harbour,
      },
      {
        id: listedId,
        slice: projectRunbookPanelSlice("harbour", "release", "panels/deploys"),
        dir: place("harbour-release-deploys"),
        runbook: { id: "release@harbour", name: "Harbour" },
        grants,
        project: harbour,
      },
      {
        id: otherId,
        slice: projectPanelSlice("lighthouse", "deploys"),
        dir: place("lighthouse-deploys"),
        runbook: lighthouse,
        grants,
        project: lighthouse,
      },
    ];
    h.write(
      "prs/manifest.json",
      JSON.stringify({ title: "PRs", storage: { kv: { maxBytes: 4096 } } }),
    );
    h.write("prs/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      installed: {
        dir: join(h.workspaceDir, "..", "plugins"),
        cacheRoot: join(h.workspaceDir, "..", "installed-cache"),
        list: () => [],
        runbooks: () => panels,
      },
    });
    try {
      for (const id of [standaloneId, listedId, otherId, "prs"])
        service.storeRequest({ op: "set", extensionId: id, key: "items", value: [id] });
      const stored = (slice: string) => h.store.get(slice, "items");
      expect(stored(projectPanelSlice("harbour", "deploys"))).toEqual([standaloneId]);

      await service.clearSlices((slice) => isProjectPanelSliceOf(slice, "harbour"));
      expect(stored(projectPanelSlice("harbour", "deploys"))).toBeUndefined();
      expect(
        stored(projectRunbookPanelSlice("harbour", "release", "panels/deploys")),
      ).toBeUndefined();
      expect(stored(projectPanelSlice("lighthouse", "deploys"))).toEqual([otherId]);
      expect(stored("prs")).toEqual(["prs"]);

      await service.setEnabled(false);
      const off = await service.offPanels();
      expect(off.filter((one) => one.project).map(({ id, project }) => ({ id, project }))).toEqual([
        { id: standaloneId, project: "Harbour" },
        { id: listedId, project: "Harbour" },
        { id: otherId, project: "Lighthouse" },
      ]);
    } finally {
      service.dispose();
    }
  });
});
