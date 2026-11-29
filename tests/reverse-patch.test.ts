import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

import {
  diffDiagrams,
  excalidrawToMermaid,
  patchMermaid,
  verifyPatch,
} from "../src/reverse/index.js";
import type { ReverseGraph, SceneElement } from "../src/reverse/common.js";
import { sceneOf } from "./reverseHelpers.js";

// The consumer acceptance fixture: a comment, two nodes showing the same
// label, two parallel edges, a class and a style
const FIXTURE = `flowchart TD
  %% the order flow
  A[Order] --> B[Check]
  C[Check] --> D[Ship]
  A --> B
  A -.-> B
  classDef hot fill:#f96
  class D hot
  style A stroke-width:3px
`;

const read = (scene: readonly SceneElement[], definition: string) =>
  excalidrawToMermaid(scene, { definition }).graph!;

const textOf = (scene: SceneElement[], container: string) =>
  scene.find((e) => e.type === "text" && e.containerId === container)!;

const relabel = (scene: SceneElement[], container: string, label: string) => {
  const text = textOf(scene, container);
  return scene.map((e) =>
    e === text ? { ...e, text: label, originalText: label } : e
  );
};

const without = (scene: SceneElement[], id: string) =>
  scene.filter((e) => e.id !== id && e.containerId !== id);

/** The patch of an edited scene, checked by drawing the patched Mermaid again */
const patch = async (
  definition: string,
  initial: SceneElement[],
  edited: readonly SceneElement[]
) => {
  const before = read(initial, definition);
  const after = read(edited, definition);
  const result = patchMermaid(definition, before, after);
  const left = result.mermaid
    ? await verifyPatch(result.mermaid, after, (d) => sceneOf(d), read)
    : null;
  return { result, left, after };
};

describe.each([false, true])(
  "patchMermaid (regenerated ids: %s)",
  (regenerate) => {
    const scene = () => sceneOf(FIXTURE, regenerate);
    const idOf = (s: SceneElement[], label: string, nth = 0) =>
      s.filter(
        (e) =>
          ["rectangle", "diamond", "ellipse"].includes(e.type) &&
          textOf(s, e.id)?.originalText === label
      )[nth].id;

    it("keeps the definition byte for byte when nothing changed", async () => {
      const s = await scene();
      const { result } = await patch(FIXTURE, s, s);
      expect(result.changes).toEqual([]);
      expect(result.status).toBe("unchanged");
      expect(result.mermaid).toBe(FIXTURE);
    });

    it("renames only the second of two nodes with the same label", async () => {
      const s = await scene();
      const { result, left } = await patch(
        FIXTURE,
        s,
        relabel(s, idOf(s, "Check", 1), "Recheck")
      );
      expect(result.changes).toHaveLength(1);
      expect(result.status).toBe("applied");
      expect(result.mermaid).toBe(FIXTURE.replace("C[Check]", "C[Recheck]"));
      expect(left).toEqual([]);
    });

    it("deletes the first of the parallel edges, and only it", async () => {
      const s = await scene();
      const arrows = s.filter(
        (e) =>
          e.type === "arrow" &&
          e.startBinding?.elementId === idOf(s, "Order") &&
          e.strokeStyle !== "dashed"
      );
      expect(arrows).toHaveLength(2);
      const { result, left } = await patch(
        FIXTURE,
        s,
        without(s, arrows[0].id)
      );
      expect(result.changes.map((c) => [c.op, c.entity, c.id])).toEqual([
        ["removed", "edge", "A -> B"],
      ]);
      expect(result.status).toBe("applied");
      expect(result.mermaid).toBe(
        FIXTURE.replace("A[Order] --> B[Check]", "A[Order]\n  B[Check]")
      );
      expect(left).toEqual([]);
    });

    it("keeps a freehand stroke out of the source and says so", async () => {
      const s = await scene();
      const [ink] = convertToExcalidrawElements([
        {
          type: "freedraw",
          x: 500,
          y: 500,
          points: [
            [0, 0],
            [10, 10],
          ],
        },
      ] as never) as SceneElement[];
      const edited = [...relabel(s, idOf(s, "Ship"), "Deliver"), ink];
      const { result, left } = await patch(FIXTURE, s, edited);
      expect(result.status).toBe("applied");
      expect(result.mermaid).toBe(FIXTURE.replace("D[Ship]", "D[Deliver]"));
      expect(
        excalidrawToMermaid(edited, { definition: FIXTURE }).notes
      ).toEqual(["freedraw not read, at (500,500)"]);
      expect(left).toEqual([]);
    });
  }
);

describe("patchMermaid edits", () => {
  const cases: [
    string,
    string,
    (s: SceneElement[]) => SceneElement[] | Promise<SceneElement[]>,
    string
  ][] = [
    [
      "a new node and edge",
      "flowchart LR\n  %% keep me\n  A[One] --> B[Two]\n",
      async (s) => {
        const extra = await sceneOf("flowchart LR\n  C[Three]\n");
        const shape = extra.find((e) => e.type === "rectangle")!;
        const added = extra.map((e) =>
          e.type === "rectangle"
            ? { ...e, x: e.x + 600 }
            : { ...e, x: e.x + 600 }
        );
        const b = s.find((e) => e.customData?.mermaid?.id === "B")!;
        const arrow = convertToExcalidrawElements([
          {
            type: "arrow",
            x: b.x + b.width,
            y: b.y + b.height / 2,
            points: [
              [0, 0],
              [shape.x + 600 - (b.x + b.width), 0],
            ],
            start: { id: b.id },
            end: { id: shape.id },
          },
        ] as never) as SceneElement[];
        return [...s, ...added, ...arrow];
      },
      "flowchart LR\n  %% keep me\n  A[One] --> B[Two]\n  C[Three]\n  B --> C\n",
    ],
    [
      "a relabelled and restyled edge",
      "flowchart TD\n  A --> B\n  B --> C\n",
      (s) =>
        s.map((e) =>
          e.type === "arrow" && e.endBinding?.elementId === "C"
            ? { ...e, strokeStyle: "dashed" }
            : e
        ),
      "flowchart TD\n  A --> B\n  B -.-> C\n",
    ],
    [
      "a removed node with its edges, class and style",
      "flowchart TD\n  A[Start] --> B[Mid] --> C[End]\n  class B hot\n  style B fill:#f00\n",
      (s) => without(s, "B").filter((e) => e.type !== "arrow"),
      "flowchart TD\n  A[Start]\n  C[End]\n",
    ],
    [
      "a reshaped node",
      "flowchart TD\n  A[Start] --> B\n",
      (s) =>
        s.map((e) => (e.id === "A" ? { ...e, roundness: { type: 3 } } : e)),
      "flowchart TD\n  A(Start) --> B\n",
    ],
    [
      "a renamed subgraph",
      "flowchart TD\n  subgraph S[Group]\n    A\n  end\n",
      (s) => relabel(s, "S__title", "Team"),
      "flowchart TD\n  subgraph S[Team]\n    A\n  end\n",
    ],
  ];
  it.each(cases)("%s", async (_, definition, edit, expected) => {
    const s = await sceneOf(definition);
    const { result, left } = await patch(definition, s, await edit(s));
    expect(result.unapplied).toEqual([]);
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe(expected);
    expect(left).toEqual([]);
  });

  it("says what it couldn't apply, and applies the rest", async () => {
    const definition = "flowchart TD\n  A & B --> C\n  D[Keep]\n";
    const s = await sceneOf(definition);
    const edited = relabel(
      s.filter(
        (e) => !(e.type === "arrow" && e.startBinding?.elementId === "A")
      ),
      "D",
      "Kept"
    );
    const { result } = await patch(definition, s, edited);
    expect(result.status).toBe("partial");
    expect(result.unapplied.map((u) => u.reason)).toEqual([
      "the edge shares its arrow with others (&)",
    ]);
    expect(result.mermaid).toBe("flowchart TD\n  A & B --> C\n  D[Kept]\n");
  });

  it("doesn't patch other diagram types", () => {
    const before: ReverseGraph = {
      kind: "state",
      header: "stateDiagram-v2",
      nodes: [],
      edges: [],
      groups: [],
      notes: [],
    };
    const after: ReverseGraph = {
      ...before,
      nodes: [{ id: "S", shape: "state", label: "S", members: [] }],
    };
    const result = patchMermaid("stateDiagram-v2\n", before, after);
    expect(result.status).toBe("unsupported");
    expect(result.mermaid).toBeNull();
    expect(diffDiagrams(before, after)).toHaveLength(1);
  });

  it("records where each piece stands in the definition", async () => {
    const definition = FIXTURE;
    const graph = read(await sceneOf(definition), definition);
    expect(graph.nodes.find((n) => n.id === "A")!.source).toEqual({
      lines: [2, 4, 5, 8],
    });
    expect(
      graph.edges.filter((e) => e.from === "A").map((e) => e.source)
    ).toEqual([{ lines: [2] }, { lines: [4] }, { lines: [5] }]);
  });
});
