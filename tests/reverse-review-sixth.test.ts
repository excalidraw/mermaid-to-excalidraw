/**
 * Probes from the sixth review of the way back: a patch either makes the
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

describe("patchMermaid, sixth review", () => {
  it.each([
    'flowchart TD\n  A["user@{host"]\n  subgraph S[Group]\n    D{Check}\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
    'flowchart TD\n  subgraph S[Group]\n    A@{\n      icon: "fa:fa-user"\n      form: "a}b"\n      label: |\n        end\n    }\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
    'flowchart TD\n  A["note; accDescr { draft"]\n  subgraph S[Group]\n    accTitle: Close "quote\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
    "flowchart TD\n  accDescr { hello } subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n",
    'flowchart TD\n  accDescr { hello "world }; subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
    "%%{init: {}}%% %%{wrap}%% flowchart TD\n  subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n",
    "%%{init:\n  {}\n}%% flowchart TD\n  subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n",
  ])("removes an edge in its subgraph faithfully: %s", async (definition) => {
    const result = await faithful(definition, withoutEdgeFrom("B"));
    expect(result.status).toBe("applied");
  });

  it.each([
    'flowchart TD\n  A["user@{host"] --> B[Two]\n  B --> C[Three]\n',
    'flowchart TD\n  A["note; accDescr { draft"] --> B[Two]\n  B --> C[Three]\n',
    "flowchart TD\n  %%{init: {}}%% %%{wrap}%% A[One] --> B[Two]\n  B --> C[Three]\n",
  ])("removes a node faithfully: %s", async (definition) => {
    const result = await faithful(definition, withoutNode("B"));
    expect(result.status).toBe("applied");
  });

  it("reads the header after two inline directives", () => {
    expect(
      excalidrawToMermaid([], {
        definition: "%%{init: {}}%% %%{wrap}%% flowchart TD\n  A --> B\n",
      }).type
    ).toBe("flowchart");
  });

  it.each(["First<br/>Second", "xfa:fa-check", "a <b>bold</b> one"])(
    "refuses the label %s Mermaid would rewrite",
    async (label) => {
      const result = await faithful(
        "flowchart TD\n  A[Plain] --> B[End]\n",
        relabel("A", "Plain", label)
      );
      expect(result.status).toBe("unsupported");
    }
  );

  it.each(["List<T>", "Map<K, V>"])(
    "writes the label %s, which Mermaid keeps",
    async (label) => {
      const result = await faithful(
        "flowchart TD\n  A[Plain] --> B[End]\n",
        relabel("A", "Plain", label)
      );
      expect(result.status).toBe("applied");
    }
  );

  it("keeps a line break in an unquoted label made a box", async () => {
    const result = await faithful(
      "flowchart TD\n  A(/dir\\nfile) --> B[End]\n",
      (scene) =>
        scene.map((e) =>
          e.id === "A" ? { ...e, type: "rectangle", roundness: null } : e
        )
    );
    expect(result.status).toBe("applied");
  });

  it.each([
    "flowchart TD\n  direction LR %% flow from A to B\n  A[One] --> B[Two]\n",
    "flowchart TD\naccTitle: Flow direction LR for A\n  A[One] --> B[Two]\n",
  ])("edits a node beside a direction it isn't in: %s", async (definition) => {
    const result = await faithful(definition, relabel("A", "One", "Uno"));
    expect(result.status).toBe("applied");
  });
});
