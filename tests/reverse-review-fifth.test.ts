/**
 * Probes from the fifth review of the way back: a patch either makes the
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

const unwrap =
  (id: string, arrow?: (e: SceneElement) => boolean) =>
  (scene: SceneElement[]) =>
    scene.filter(
      (e) =>
        e.id !== id &&
        e.id !== `${id}__title` &&
        e.containerId !== `${id}__title` &&
        !(e.type === "arrow" && arrow?.(e))
    );

const move =
  (ids: string[], dx = 800) =>
  (scene: SceneElement[]) =>
    scene.map((e) =>
      ids.includes(e.id) || ids.includes(e.containerId ?? "")
        ? { ...e, x: e.x + dx }
        : e
    );

const addBox = (label: string) => (scene: SceneElement[]) =>
  [
    ...scene,
    {
      id: "new_rect_abcdefghijklmno12345",
      type: "rectangle",
      x: 600,
      y: 600,
      width: 100,
      height: 50,
      roundness: null,
    } as SceneElement,
    {
      id: "new_text_abcdefghijklmno12345",
      type: "text",
      containerId: "new_rect_abcdefghijklmno12345",
      x: 610,
      y: 610,
      width: 80,
      height: 30,
      text: label,
      originalText: label,
    } as SceneElement,
  ];

describe("patchMermaid, fifth review", () => {
  it.each(["interpolate", "Interpolate"])(
    "adds a node labeled %s under an id that is no keyword",
    async (label) => {
      const result = await faithful(
        "flowchart TD\n  A[Start] --> B[Step]\n",
        addBox(label)
      );
      expect(result.status).toBe("applied");
    }
  );

  it("reads a bare `direction` as a node", async () => {
    const result = await faithful(
      "flowchart TD\n  direction --> B[App]\n  B --> C[Deploy]\n",
      withoutNode("B")
    );
    expect(result.status).toBe("applied");
  });

  it("moves a bare `direction` node out of its subgraph faithfully", async () => {
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    direction\n    B[Stay]\n  end\n  X[Out] --> direction[Dir]\n",
      move(["direction"])
    );
  });

  it("reads `accTitle{Check}` as a node", async () => {
    const result = await faithful(
      "flowchart TD\n  accTitle{Check} --> B[App]\n  B --> C[Deploy]\n",
      withoutNode("B")
    );
    expect(result.status).toBe("applied");
  });

  it("keeps a `;` inside accessibility text", async () => {
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    accDescr: phase 1; end\n    A[One]\n  end\n",
      unwrap("S")
    );
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    accDescr: phase 1; end\n    B --> C[Two]\n  end\n  X[Out] --> B\n",
      withoutEdgeFrom("B")
    );
  });

  it.each([
    'flowchart TD\n  A[One]; accDescr {\n    Part "A\n  }\n  subgraph S[Group]\n    accTitle: Close "quote\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
    "flowchart TD\n  accDescr {\n    hello\n  }; subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n",
  ])("reads an accDescr block that shares a line: %j", async (d) => {
    await faithful(d, withoutEdgeFrom("B"));
  });

  it("reads a statement after an inline directive", async () => {
    await faithful(
      "flowchart TD\n  %%{init: {}}%% A[One] --> B[Two]\n  B --> C[Three]\n",
      withoutNode("B")
    );
  });

  it("reads a header after an inline directive", async () => {
    const d =
      "%%{init: {'theme': 'base'}}%% flowchart TD\n  subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n";
    expect(excalidrawToMermaid(await sceneOf(d), { definition: d }).type).toBe(
      "flowchart"
    );
    await faithful(d, withoutEdgeFrom("B"));
  });

  it("reads an `end` inside @{ } metadata as no end", async () => {
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A@{\n      shape: rect\n      label: |\n        end\n    }\n    B --> C[Two]\n  end\n  X[Out] --> B\n",
      withoutEdgeFrom("B")
    );
  });

  it("reads an unspaced & as part of an id", async () => {
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    X[One]\n  end\n  A&S[KeepMe]\n",
      unwrap("S")
    );
    await faithful(
      "flowchart TD\n  X[Start] --> B\n  A&B[Other]\n",
      relabel("B", "B", "Renamed")
    );
  });

  it("keeps the shape and label of A(-Label-)", async () => {
    const d = "flowchart TD\n  A(-Label-) --> B[End]\n";
    await faithful(d, relabel("A", "Label", "Updated"));
    await faithful(d, (scene) =>
      scene.map((e) => (e.id === "A" ? { ...e, type: "diamond" } : e))
    );
  });

  it("reads `-. text -.->` as one link", async () => {
    const result = await faithful(
      "flowchart TD\n  A[Start] -. yes -.-> B[Mid] --> C[End]\n  B --> D[Side]\n",
      withoutNode("B")
    );
    expect(result.status).toBe("applied");
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[Start] -. yes -.-> B --> C[End]\n    B[Mid]\n  end\n",
      move(["B"])
    );
  });

  it("keeps an entity in an unquoted label made a box", async () => {
    const result = await faithful(
      "flowchart TD\n  A(/#35;tag/) --> B[End]\n",
      (scene) =>
        scene.map((e) =>
          e.id === "A" ? { ...e, type: "rectangle", roundness: null } : e
        )
    );
    expect(result.status).toBe("applied");
  });

  it.each(["#a_b;", "a &amp; b", "&quot;hi&quot;", "a & b"])(
    "keeps the label %s as written",
    async (label) => {
      const result = await faithful(
        "flowchart TD\n  A[Plain] --> B[End]\n",
        relabel("A", "Plain", label)
      );
      expect(result.status).toBe("applied");
    }
  );

  it.each([
    "<b>bold</b>",
    "fa:fa-check ok",
    'use "direction LR" here',
    "direction TB",
  ])("never says applied for a label Mermaid rewrites: %s", async (label) => {
    await faithful(
      "flowchart TD\n  A[Plain] --> B[End]\n",
      relabel("A", "Plain", label)
    );
    await faithful(
      "flowchart TD\n  A[One] -->|go| B[Two]\n",
      relabel("", "go", label)
    );
  });

  it("unwraps no subgraph whose edge it can't remove", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S & B[Two] --> C[Out]\n",
      unwrap("S", (e) => e.startBinding?.elementId === "S")
    );
    expect(result.applied.map((c) => c.entity)).not.toContain("group");
  });
});
