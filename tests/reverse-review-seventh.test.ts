/**
 * Probes from the seventh review of the way back: a patch either makes the
 * edit faithfully (the patched Mermaid parses and reads as the scene) or
 * lists it as not applied, never `applied` for an edit made wrongly.
 */
import {
  excalidrawToMermaid,
  patchMermaid,
  verifyPatch,
} from "../src/reverse/index.js";
import type { SceneElement } from "../src/reverse/common.js";
import { sceneOf } from "./reverseHelpers.js";

const read = (scene: readonly SceneElement[], definition: string) =>
  excalidrawToMermaid(scene, { definition }).graph!;

const faithful = async (
  definition: string,
  edit: (scene: SceneElement[]) => SceneElement[]
) => {
  const scene = await sceneOf(definition);
  const after = read(edit(scene), definition);
  const result = patchMermaid(definition, read(scene, definition), after);
  if (result.status === "applied" || result.status === "partial") {
    const left = await verifyPatch(
      result.mermaid!,
      after,
      (d) => sceneOf(d),
      read
    );
    if (result.status === "applied") {
      expect(left).toEqual([]);
    }
  }
  return result;
};

const withoutNode = (id: string) => (scene: SceneElement[]) =>
  scene.filter(
    (e) => e.id !== id && e.containerId !== id && e.type !== "arrow"
  );

const withoutEdgeFrom = (id: string) => (scene: SceneElement[]) =>
  scene.filter(
    (e) => !(e.type === "arrow" && e.startBinding?.elementId === id)
  );

const relabel =
  (container: string, from: string, to: string) => (scene: SceneElement[]) =>
    scene.map((e) =>
      e.type === "text" &&
      (e.containerId === container || e.text === from) &&
      e.text === from
        ? { ...e, text: to, originalText: to }
        : e
    );

describe("patchMermaid, seventh review", () => {
  it("keeps a node in its subgraph past a string closing with `A@{`", async () => {
    const definition =
      'flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n    A@{\n      label: "first\n      second" }\n  end\n  D{Check}\n  B --> C[Two]\n';
    const result = await faithful(definition, withoutEdgeFrom("K"));
    expect(result.status).toBe("applied");
  });

  it("reads on past a string closing with `A@{`", async () => {
    const definition =
      'flowchart TD\n  A@{\n    label: "first\n    second" }\n  B[One] --> C[Two]\n  C --> D[Three]\n';
    const result = await faithful(definition, withoutNode("C"));
    expect(result.status).toBe("applied");
  });

  it.each([
    ["relabels", relabel("B", "B", "Updated")],
    ["removes an edge", withoutEdgeFrom("B")],
  ])(
    "%s nothing Mermaid reads as `direction` after `accDescr { a }`",
    async (_, edit) => {
      const definition =
        'flowchart TD\naccDescr { hello } X[Ghost] --> B["direction LR"]\n  B --> C[Three]\n';
      const result = await faithful(definition, edit);
      expect(result.status).not.toBe("applied");
    }
  );

  it.each([
    ['flowchart TD\n  A[Plain]\n  B["Two Words"] --> C[Three]\n', "Plain"],
    [
      'flowchart TD\n  A[One] -->|old| B[Two]\n  C["Two Words"] --> D[Three]\n',
      "old",
    ],
    ['flowchart TD\n  A[Plain]\n  B["Two Words"] --> C[Three]\n', "Plain"],
  ])(
    "refuses a label Mermaid would requote across: %s",
    async (definition, from) => {
      for (const to of ["<T> <U=", "<U=", '<T a="b">']) {
        const result = await faithful(definition, relabel("A", from, to));
        expect(result.status).toBe("unsupported");
      }
    }
  );

  it("reads the header past front matter holding `%%{`", async () => {
    const definition =
      "---\ntitle: |\n  %%{foo\n---\n%%{init: {}}%%\nflowchart TD\n  A[One] --> B[Two]\n";
    const result = await faithful(definition, relabel("A", "One", "Updated"));
    expect(result.status).toBe("applied");
  });
});
