/**
 * Probes from the eighth review of the way back: a patch either makes the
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

describe("patchMermaid, eighth review", () => {
  // (where the reading is in doubt, since the ninth review, the patch
  // refuses the whole definition)
  it.each([
    [
      'flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n    A@{\n      %% item\'s "label\n      shape: rect\n    }\n  end\n  D["a}b"]\n  B --> C[Two]\n',
      "unsupported",
    ],
    [
      'flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n    A -- user@{host --> X["first\n      second"]\n  end\n  D{Check}\n  B --> C[Two]\n',
      "unsupported",
    ],
    [
      'flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n    A@{ label: "first\n      second" } --> X["hello\n    world"]\n  end\n  %% "\n  B --> C[Two]\n',
      "unsupported",
    ],
    [
      'flowchart TD\n  accDescr { hello } subgraph S[Group]; A["first\n    direction LR"]\n    K[Keep] --> B\n  end\n  B --> C[Two]\n',
      "applied",
    ],
    [
      'flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n  accDescr { hello } end; A["first\n    direction LR"]\n  B --> C[Two]\n',
      "applied",
    ],
    [
      "flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\naccDescr { hello }end; direction LR\n  B --> C[Two]\n",
      "unsupported",
    ],
  ])("keeps a node in its subgraph: %s", async (definition, status) => {
    const result = await faithful(definition, withoutEdgeFrom("K"));
    expect(result.status).toBe(status);
  });

  it("reads on past a comment in `A@{`", async () => {
    const definition =
      "flowchart TD\n  A@{\n    %% item's \"label\n    shape: rect\n  }\n  B[One] --> C[Two]\n  C --> D[Three]\n";
    const result = await faithful(definition, withoutNode("C"));
    expect(result.status).toBe("unsupported");
  });

  it("ends front matter only at its own indent", async () => {
    const definition =
      "---\ntitle: |\n  %%{a\n  ---\n  }%%\n---\nflowchart TD\n  A[One] --> B[Two]\n";
    const result = await faithful(definition, relabel("A", "One", "Updated"));
    expect(result.status).toBe("applied");
  });
});
