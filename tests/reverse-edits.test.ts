import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

import { diffGraphs, excalidrawToMermaid } from "../src/reverse/index.js";
import type { SceneElement } from "../src/reverse/common.js";
import { duplicate, sceneOf } from "./reverseHelpers.js";

const shapeNamed = (scene: SceneElement[], label: string) => {
  const text = scene.find(
    (e) => e.type === "text" && (e.originalText ?? e.text) === label
  )!;
  return scene.find((e) => e.id === text.containerId)!;
};

const reverse = (scene: SceneElement[], definition: string) =>
  excalidrawToMermaid(scene, { definition });

describe("excalidrawToMermaid after edits", () => {
  it("reads a duplicated node as a new node, not a second one of its name", async () => {
    const definition = "flowchart TD\n  A[Start] --> B[End]\n";
    const scene = await sceneOf(definition);
    const result = reverse(
      duplicate(scene, shapeNamed(scene, "Start")),
      definition
    );
    const ids = result.graph!.nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("A");
    expect(ids).toHaveLength(3);
  });

  it.each([
    "classDiagram\n  class Animal\n  class Dog\n  Animal <|-- Dog\n",
    "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy\n",
    'C4Context\n  Person(u, "User")\n  System(s, "Shop")\n  Rel(u, s, "buys")\n',
    "kanban\n  todo[Todo]\n    t1[Write]\n",
  ])(
    "never names two nodes alike after a duplicate: %s",
    async (definition) => {
      const scene = await sceneOf(definition);
      const named = scene.filter(
        (e) =>
          e.customData?.mermaid?.id &&
          !e.customData.mermaid.role &&
          e.type !== "text"
      );
      let edited = scene;
      for (const element of named) {
        edited = duplicate(edited, element, 2000);
      }
      const result = reverse(edited, definition);
      const ids = result.graph!.nodes.map((n) => n.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  );

  it.each([
    "flowchart TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C((Done))\n  subgraph S[Group]\n    C\n  end\n",
    "classDiagram\n  class Animal {\n    +name\n  }\n  Animal <|-- Dog\n",
    "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : go\n  Busy --> [*]\n",
    "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n",
    "sequenceDiagram\n  participant A\n  participant B\n  A->>B: hi\n  Note over A: n\n",
  ])("reads the same with regenerated ids: %s", async (definition) => {
    const kept = reverse(await sceneOf(definition), definition);
    const regenerated = reverse(await sceneOf(definition, true), definition);
    expect(diffGraphs(kept.graph!, regenerated.graph!)).toEqual([]);
    expect(regenerated.mermaid).toBe(kept.mermaid);
  });

  it("tells two parallel edges apart when one is deleted", async () => {
    const definition = "flowchart LR\n  A --> B\n  A -.-> B\n";
    const scene = await sceneOf(definition);
    const before = reverse(scene, definition);
    expect(before.graph!.edges).toHaveLength(2);
    const dashed = scene.find(
      (e) => e.type === "arrow" && e.strokeStyle === "dashed"
    )!;
    const after = reverse(
      scene.filter((e) => e !== dashed),
      definition
    );
    expect(diffGraphs(before.graph!, after.graph!)).toEqual([
      "removed edge A -> B",
    ]);
    expect(diffGraphs(before.graph!, before.graph!)).toEqual([]);
  });

  it.each([
    ["flowchart TD\n  A --> A\n", "A --> A"],
    ['C4Context\n  System(s, "Shop")\n  Rel(s, s, "calls")\n', "Rel(s, s"],
  ])("keeps self-loops: %s", async (definition, expected) => {
    const scene = await sceneOf(definition);
    if (scene.some((e) => e.type === "image")) {
      return;
    }
    const result = reverse(scene, definition);
    expect(result.mermaid).toContain(expected);
    expect(result.notes).toEqual([]);
  });

  it("takes only the header from a first line holding statements", async () => {
    const definition = "flowchart TD; A-->B\n";
    const scene = await sceneOf(definition);
    const result = reverse(
      scene.filter((e) => e.type !== "arrow"),
      definition
    );
    expect(result.mermaid!.split("\n")[0]).toBe("flowchart TD");
    expect(result.mermaid).not.toContain("-->");
  });

  it("keeps each card in its column when the columns swap places", async () => {
    const definition =
      "kanban\n  left[Left]\n    a[Card A]\n  right[Right]\n    b[Card B]\n";
    const scene = await sceneOf(definition);
    const columnOf = (id: string) =>
      scene.find((e) => e.customData?.mermaid?.id === id)!;
    const dx = columnOf("right").x - columnOf("left").x;
    const inLeft = (e: SceneElement) =>
      e.x >= columnOf("left").x - 1 && e.x < columnOf("right").x - 1;
    const swapped = scene.map((e) =>
      inLeft(e) ? { ...e, x: e.x + dx } : { ...e, x: e.x - dx }
    );
    const before = reverse(scene, definition);
    const after = reverse(swapped, definition);
    expect(after.graph!.nodes.map((n) => [n.id, n.parent])).toEqual(
      expect.arrayContaining([
        ["a", "left"],
        ["b", "right"],
      ])
    );
    expect(
      diffGraphs(before.graph!, after.graph!).filter((l) =>
        l.startsWith("moved")
      )
    ).toEqual([]);
  });

  const requirement =
    "requirementDiagram\n  requirement r1 {\n    id: 1\n    text: the text\n    risk: high\n    verifymethod: test\n  }\n";
  const valueText = (scene: SceneElement[], value: string) =>
    scene.find(
      (e) =>
        e.type === "text" &&
        e.customData?.mermaid?.role === "value" &&
        String(e.originalText ?? e.text).toLowerCase() === value
    )!;

  it("keeps a requirement field's value when it is nudged", async () => {
    const scene = await sceneOf(requirement);
    const high = valueText(scene, "high");
    const nudged = scene.map((e) => (e === high ? { ...e, y: e.y + 8 } : e));
    const result = reverse(nudged, requirement);
    expect(result.graph!.nodes[0].members).toContain("risk: high");
    expect(
      diffGraphs(reverse(scene, requirement).graph!, result.graph!)
    ).toEqual([]);
  });

  it("changes only the field whose value was edited", async () => {
    const scene = await sceneOf(requirement);
    const high = valueText(scene, "high");
    const edited = scene.map((e) =>
      e === high ? { ...e, text: "Low", originalText: "Low" } : e
    );
    expect(
      diffGraphs(
        reverse(scene, requirement).graph!,
        reverse(edited, requirement).graph!
      )
    ).toEqual([
      'r1: added member "risk: low"',
      'r1: removed member "risk: high"',
    ]);
  });

  it("reports a shape it can't read instead of dropping it silently", async () => {
    const scene = await sceneOf(requirement);
    const [ellipse] = convertToExcalidrawElements([
      { type: "ellipse", x: 900, y: 900, width: 40, height: 40 },
    ] as never) as SceneElement[];
    const result = reverse([...scene, ellipse], requirement);
    expect(result.notes).toEqual(["ellipse not read, at (900,900)"]);
  });

  it("reads an untagged drawing", () => {
    const scene = convertToExcalidrawElements([
      {
        type: "rectangle",
        id: "r1xxxxxxxxxxxxxxxxxxxx",
        x: 0,
        y: 0,
        width: 120,
        height: 60,
        label: { text: "Order" },
      },
      {
        type: "diamond",
        id: "r2xxxxxxxxxxxxxxxxxxxx",
        x: 0,
        y: 200,
        width: 120,
        height: 80,
        label: { text: "Paid?" },
      },
      {
        type: "arrow",
        x: 60,
        y: 60,
        points: [
          [0, 0],
          [0, 140],
        ],
        start: { id: "r1xxxxxxxxxxxxxxxxxxxx" },
        end: { id: "r2xxxxxxxxxxxxxxxxxxxx" },
      },
    ] as never) as SceneElement[];
    const result = excalidrawToMermaid(scene, { type: "flowchart" });
    expect(result.mermaid).toBe(
      'flowchart TD\n  Order["Order"]\n  Paid{"Paid?"}\n  Order --> Paid\n'
    );
    expect(result.notes).toEqual([]);
  });
});
