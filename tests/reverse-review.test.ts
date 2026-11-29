/**
 * What a patch must never do: say `applied` for an edit it made wrongly.
 * Each case is a probe from the review of the way back; a patch either
 * makes the edit faithfully (the patched Mermaid parses and reads as the
 * scene) or lists it as not applied.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

import { parseMermaidToExcalidraw } from "../src/index.js";
import {
  excalidrawToMermaid,
  patchMermaid,
  tagMermaidElements,
  verifyPatch,
} from "../src/reverse/index.js";
import type { SceneElement } from "../src/reverse/common.js";
import { indexFlowchart } from "../src/reverse/flowchartSource.js";
import { sceneOf } from "./reverseHelpers.js";

const read = (scene: readonly SceneElement[], definition: string) =>
  excalidrawToMermaid(scene, { definition }).graph!;

const run = async (
  definition: string,
  edit: (scene: SceneElement[]) => SceneElement[]
) => {
  const scene = await sceneOf(definition);
  const after = read(edit(scene), definition);
  const result = patchMermaid(definition, read(scene, definition), after);
  const left =
    result.mermaid === null
      ? null
      : await verifyPatch(result.mermaid, after, (d) => sceneOf(d), read);
  return { result, left };
};

const noArrows = (scene: SceneElement[]) =>
  scene.filter((e) => e.type !== "arrow");

const withoutNode = (id: string) => (scene: SceneElement[]) =>
  scene.filter(
    (e) => e.id !== id && e.containerId !== id && e.type !== "arrow"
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

describe("patchMermaid keeps what it doesn't change", () => {
  it("keeps a node's :::class when an edge is deleted", async () => {
    const { result, left } = await run(
      "flowchart TD\n  classDef hot fill:#f96\n  A[Start]:::hot --> B[End]\n",
      noArrows
    );
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe(
      "flowchart TD\n  classDef hot fill:#f96\n  A[Start]:::hot\n  B[End]\n"
    );
    expect(left).toEqual([]);
  });

  it("removes a node with its :::class and leaves other lines alone", async () => {
    const definition =
      "flowchart TD\n  %% untouched comment   \n  classDef hot fill:#f96\n  A[Start] --> B[End]:::hot\n";
    const { result, left } = await run(definition, withoutNode("B"));
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe(
      "flowchart TD\n  %% untouched comment   \n  classDef hot fill:#f96\n  A[Start]\n"
    );
    expect(left).toEqual([]);
  });

  it("keeps a bare node in its subgraph when it's mentioned outside", async () => {
    const definition =
      "flowchart TD\n  X --> A\n  subgraph S[Group]\n    A --> B\n  end\n";
    const { result, left } = await run(definition, (scene) =>
      scene.filter(
        (e) => !(e.type === "arrow" && e.startBinding?.elementId === "A")
      )
    );
    expect(result.status).toBe("applied");
    expect(left).toEqual([]);
  });

  it("keeps <--> when a label changes", async () => {
    const { result, left } = await run(
      "flowchart TD\n  A <-->|sync| B\n",
      (scene) =>
        scene.map((e) =>
          e.type === "text" && e.text === "sync"
            ? { ...e, text: "async", originalText: "async" }
            : e
        )
    );
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe('flowchart TD\n  A <-->|"async"| B\n');
    expect(left).toEqual([]);
  });

  it("renames every declaration of a node", async () => {
    const { result, left } = await run(
      "flowchart TD\n  A[Start] --> B[Left]\n  A[Start] --> C[Right]\n",
      relabel("A", "Start", "Begin")
    );
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe(
      "flowchart TD\n  A[Begin] --> B[Left]\n  A[Begin] --> C[Right]\n"
    );
    expect(left).toEqual([]);
  });

  it("renames a node with a hyphenated id in place", async () => {
    const { result, left } = await run(
      "flowchart TD\n  auth-api[Auth API] --> user-db[User DB]\n",
      relabel("auth-api", "Auth API", "Auth Service")
    );
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe(
      "flowchart TD\n  auth-api[Auth Service] --> user-db[User DB]\n"
    );
    expect(left).toEqual([]);
  });
});

describe("patchMermaid refuses what it can't do faithfully", () => {
  it("an edge whose twin is in a statement it doesn't read", async () => {
    const definition = "flowchart TD\n  A ~~~ B\n  A e1@--> B\n";
    const removed = await run(definition, noArrows);
    expect(removed.result.status).toBe("unsupported");
    const dashed = await run(definition, (scene) =>
      scene.map((e) =>
        e.type === "arrow" ? { ...e, strokeStyle: "dashed" } : e
      )
    );
    expect(dashed.result.status).toBe("unsupported");
  });

  it.each([
    "flowchart TD\n  A[Loop] --> A\n  B[Keep]\n",
    "flowchart TD\n  A[One] --> B[Two] --> A\n",
  ])("a node twice in one chain: %j", async (definition) => {
    const { result } = await run(definition, withoutNode("A"));
    expect(result.status).not.toBe("applied");
    expect(result.unapplied.map((u) => u.change.id)).toContain("A");
  });

  it("moving a subgraph out of another", async () => {
    const definition =
      "flowchart TD\n  subgraph Outer[Outer]\n    B[Stay]\n    subgraph Inner[Inner]\n      A[Move]\n    end\n  end\n";
    const { result } = await run(definition, (scene) =>
      scene.map((e) =>
        ["Inner", "Inner__title", "A"].includes(e.id) ||
        ["Inner__title", "A"].includes(e.containerId ?? "")
          ? { ...e, x: e.x + 800 }
          : e
      )
    );
    expect(result.status).not.toBe("applied");
  });

  it("removing an edge a linkStyle counts", async () => {
    const definition =
      "flowchart TD\n  A --> B\n  C --> D\n  linkStyle 1 stroke:#ff0000,stroke-width:4px\n";
    const { result } = await run(definition, (scene) =>
      scene.filter(
        (e) => !(e.type === "arrow" && e.startBinding?.elementId === "A")
      )
    );
    expect(result.status).toBe("unsupported");
  });
});

describe("indexFlowchart", () => {
  it("closes a subgraph it can't name at its own end", () => {
    const source = indexFlowchart(
      'flowchart TD\n  subgraph Outer[Outer]\n    subgraph "Inner Group"\n      A\n    end\n    B\n  end\n'
    );
    const outer = source.statements.find(
      (s) => s.type === "subgraph" && s.id === "Outer"
    );
    const b = source.statements.find(
      (s) => s.type === "chain" && s.groups[0][0].id === "B"
    );
    expect(b?.parent).toBe("Outer");
    expect(outer?.type === "subgraph" && outer.endSpan?.start).toBe(
      source.text.lastIndexOf("end")
    );
  });
});

describe("tags without names", () => {
  it.each([
    [
      "kanban\n  col1[Todo]\n    c1[Write]\n  col2[Done]\n    c2[Ship]\n",
      "kanban\n  Todo[Todo]\n    Write[Write]\n  Done[Done]\n    Ship[Ship]\n",
    ],
    [
      'C4Context\n  title System Overview\n  Enterprise_Boundary(b1, "Corp") {\n    System(s1, "App")\n  }\n  Enterprise_Boundary(b2, "Partner") {\n    System(s2, "Ext")\n  }\n',
      'C4Context\n  title System Overview\n  Enterprise_Boundary(Corp, "Corp") {\n    System(App, "App")\n  }\n  Enterprise_Boundary(Partner, "Partner") {\n    System(Ext, "Ext")\n  }\n',
    ],
    [
      "architecture-beta\n  group g1(cloud)[Public]\n  group g2(cloud)[Private]\n  service s1(server)[Web] in g1\n  service s2(database)[DB] in g2\n",
      "architecture-beta\n  group Private(cloud)[Private]\n  group Public(cloud)[Public]\n  service DB(database)[DB] in Private\n  service Web(server)[Web] in Public\n",
    ],
  ])("reads each title as its own: %j", async (definition, expected) => {
    const { elements } = await parseMermaidToExcalidraw(definition);
    const scene = tagMermaidElements(
      convertToExcalidrawElements(elements as never) as SceneElement[],
      { ids: false }
    );
    const { mermaid, notes } = excalidrawToMermaid(scene, { definition });
    expect(notes).toEqual([]);
    expect(mermaid).toBe(expected);
  });
});

describe("regenerated ids", () => {
  const TESTCASES = join(__dirname, "..", "testcases");
  const files = ["features", "examples"].flatMap((dir) =>
    readdirSync(join(TESTCASES, dir))
      .filter((f) => f.endsWith(".mmd"))
      .map((f) => join(dir, f))
  );
  it.each(files)("%s reads the same", async (file) => {
    const definition = readFileSync(join(TESTCASES, file), "utf8");
    const kept = excalidrawToMermaid(await sceneOf(definition, false), {
      definition,
    }).mermaid;
    const fresh = excalidrawToMermaid(await sceneOf(definition, true), {
      definition,
    }).mermaid;
    expect(fresh).toBe(kept);
  });
});

/** Applied, and the patched Mermaid reads as the scene; or not applied */
const faithful = async (
  definition: string,
  edit: (scene: SceneElement[]) => SceneElement[]
) => {
  const { result, left } = await run(definition, edit);
  if (result.status === "applied") {
    expect(left).toEqual([]);
  }
  return result;
};

const move =
  (ids: string[], dx = 800) =>
  (scene: SceneElement[]) =>
    scene.map((e) =>
      ids.includes(e.id) || ids.includes(e.containerId ?? "")
        ? { ...e, x: e.x + dx }
        : e
    );

const withoutEdgeFrom = (id: string) => (scene: SceneElement[]) =>
  scene.filter(
    (e) => !(e.type === "arrow" && e.startBinding?.elementId === id)
  );

describe("patchMermaid, second review", () => {
  it.each([
    "flowchart TD\n  subgraph auth-tier[Auth Tier]\n    A --> B\n  end\n  subgraph auth[Auth]\n    X --> A\n  end\n",
    'flowchart TD\n  subgraph "First Group"\n    A --> B\n  end\n  subgraph "Second Group"\n    X --> A\n  end\n',
  ])("keeps a node in its own subgraph: %j", async (definition) => {
    await faithful(definition, withoutEdgeFrom("A"));
  });

  it("renames a subgraph with a hyphenated id", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph auth-tier[Auth Tier]\n    A[One]\n  end\n",
      relabel("auth-tier__title", "Auth Tier", "Auth Layer")
    );
    expect(result.status).toBe("applied");
  });

  it.each(["<==>", "o==o", "x==x", "<-->", "o--o"])(
    "removes the heads of %s",
    async (link) => {
      const result = await faithful(`flowchart TD\n  A ${link} B\n`, (scene) =>
        scene.map((e) =>
          e.type === "arrow"
            ? { ...e, startArrowhead: null, endArrowhead: null }
            : e
        )
      );
      expect(result.status).toBe("applied");
    }
  );

  it("clears a node's label", async () => {
    const result = await faithful(
      "flowchart TD\n  A[Start] --> B[End]\n",
      relabel("A", "Start", "")
    );
    expect(result.status).toBe("applied");
  });

  it("clears a subgraph's title", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n",
      (scene) =>
        scene.filter((e) => e.id !== "S__title" && e.containerId !== "S__title")
    );
    expect(result.status).toBe("applied");
  });

  it.each([
    [
      "1",
      "flowchart TD\n  subgraph S[Group]\n    1[First]\n    B[Stay]\n  end\n",
    ],
    [
      "_a",
      "flowchart TD\n  subgraph S[Group]\n    _a[Hidden]\n    B[Stay]\n  end\n",
    ],
  ])("moves node %s out of its subgraph", async (id, definition) => {
    const result = await faithful(definition, move([id]));
    expect(result.status).toBe("applied");
  });

  it("unwraps a subgraph and deletes its edge", async () => {
    await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S --> C[Out]\n",
      (scene) =>
        scene.filter(
          (e) =>
            e.id !== "S" &&
            e.id !== "S__title" &&
            e.containerId !== "S__title" &&
            e.type !== "arrow"
        )
    );
  });

  it("moves a bare node with its class", async () => {
    const result = await faithful(
      "flowchart TD\n  classDef hot fill:#f96\n  subgraph S[Group]\n    A:::hot\n    B[Stay]\n  end\n",
      move(["A"])
    );
    expect(result.mermaid).toContain("A:::hot");
  });
});

describe("ids: false on scenes whose ids weren't regenerated", () => {
  it.each([
    [
      "stateDiagram-v2\n  s1: Idle\n  s1 --> s2\n  s2: Running\n",
      /\bs1\b|\bs2\b/,
    ],
    ['classDiagram\n  class c1["OrderItem"]\n', /\bc1\b/],
    ['erDiagram\n  ORD["Order"] {\n    int id PK\n  }\n', /\bORD\b/],
    ["sequenceDiagram\n  participant u as User\n  u->>u: ping\n", /\bu\b/],
  ])("names nothing after an Excalidraw id: %j", async (definition, name) => {
    const { elements } = await parseMermaidToExcalidraw(definition);
    const scene = tagMermaidElements(
      convertToExcalidrawElements(elements as never, {
        regenerateIds: false,
      }) as SceneElement[],
      { ids: false }
    );
    expect(excalidrawToMermaid(scene, { definition }).mermaid).not.toMatch(
      name
    );
  });

  it("keeps an unaliased participant's name", async () => {
    const definition =
      "sequenceDiagram\n  participant User\n  User->>User: ping\n";
    const { elements } = await parseMermaidToExcalidraw(definition);
    const scene = tagMermaidElements(
      convertToExcalidrawElements(elements as never, {
        regenerateIds: false,
      }) as SceneElement[],
      { ids: false }
    );
    expect(excalidrawToMermaid(scene, { definition }).mermaid).toContain(
      "participant User\n"
    );
  });
});

// Every flowchart fixture, every one-element edit: a patch is faithful or not applied
const moveXY =
  (ids: string[], dx: number, dy: number) => (scene: SceneElement[]) =>
    scene.map((e) =>
      ids.includes(e.id) || ids.includes(e.containerId ?? "")
        ? { ...e, x: e.x + dx, y: e.y + dy }
        : e
    );

/** The patch for an edge added from FROM to TO, and what is left of it */
const addEdge = async (definition: string, from: string, to: string) => {
  const before = read(await sceneOf(definition), definition);
  const after = {
    ...before,
    edges: [
      ...before.edges,
      { from, to, style: "solid" as const, head: true, label: null },
    ],
  };
  const result = patchMermaid(definition, before, after);
  const left =
    result.mermaid === null
      ? null
      : await verifyPatch(result.mermaid, after, (d) => sceneOf(d), read);
  return { result, left };
};

describe("patchMermaid, third review", () => {
  it("doesn't turn an emptied subgraph with an edge into a node", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S --> B[Outside]\n",
      moveXY(["A"], 1200, 1200)
    );
    expect(result.mermaid ?? "").not.toContain("undefined");
  });

  it("moves a subgraph out and deletes an edge in a fixture", async () => {
    const definition = readFileSync(
      join(
        __dirname,
        "..",
        "testcases/features/flowchart-links-between-subgraphs.mmd"
      ),
      "utf8"
    );
    const result = await faithful(definition, (scene) =>
      moveXY(
        ["three"],
        3000,
        3000
      )(scene.filter((e) => e.id !== "c1_c2" && e.containerId !== "c1_c2"))
    );
    expect(result.mermaid ?? "").not.toContain("undefined");
  });

  it("unwraps a subgraph whose edge's other node is deleted", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S --> C[Out]\n",
      (scene) =>
        scene.filter(
          (e) =>
            !["S", "S__title", "C"].includes(e.id) &&
            !["S__title", "C"].includes(e.containerId ?? "") &&
            e.type !== "arrow"
        )
    );
    expect(result.status).toBe("applied");
    expect(result.mermaid).toBe("flowchart TD\n  A[One]\n");
  });

  it("doesn't unwrap a subgraph an invisible link names", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S ~~~ C[Out]\n",
      (scene) =>
        scene.filter(
          (e) =>
            e.id !== "S" && e.id !== "S__title" && e.containerId !== "S__title"
        )
    );
    expect(result.status).not.toBe("applied");
  });

  it.each([
    "flowchart TD\n  subgraph S[Group]\n    A[OldLabel]\n    B[Stay]\n  end\n  X[Out] --> A[RealLabel]\n",
    "flowchart TD\n  subgraph S[Group]\n    A(RealText)\n    B[Stay]\n  end\n  X[Out] --> A[RealText]\n",
    "flowchart TD\n  subgraph S[Group]\n    A[One]\n    A[Two]\n    B[Stay]\n  end\n",
  ])("moves a node declared more than once: %j", async (definition) => {
    await faithful(definition, move(["A"]));
  });

  it.each([
    "flowchart TD\n  subgraph Auth Tier\n    A --> B\n  end\n  subgraph Auth\n    X --> A\n  end\n",
    'flowchart TD\n  subgraph S[Group]\n    A["`Start\n    end\n    finish`"]\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
  ])("keeps subgraphs this reader half reads: %j", async (definition) => {
    await faithful(
      definition,
      withoutEdgeFrom(definition.includes("Auth") ? "A" : "B")
    );
  });

  it("leaves a multiline label alone when a node it names goes", async () => {
    const result = await faithful(
      'flowchart TD\n  A["`First\n  B\n  last`"]\n  B[Target] --> C[Keep]\n',
      withoutNode("B")
    );
    expect(result.mermaid ?? "").toContain("First\n  B\n  last");
  });

  it("adds no edge from a subgraph to an @{ } node in it", async () => {
    const { result, left } = await addEdge(
      'flowchart TD\n  subgraph S[Group]\n    A@{ shape: cyl, label: "Database" }\n    B[Worker]\n  end\n  X[Client] --> A\n',
      "S",
      "A"
    );
    if (result.status === "applied") {
      expect(left).toEqual([]);
    }
  });

  it.each(["`hello", "`code`", "`**bold**`"])(
    "relabels a node and an edge to %j",
    async (label) => {
      const node = await faithful(
        "flowchart TD\n  A[Plain] --> B[End]\n",
        relabel("A", "Plain", label)
      );
      expect(node.status).toBe("applied");
      const edge = await faithful(
        "flowchart TD\n  A -->|go| B\n",
        relabel("", "go", label)
      );
      expect(edge.status).toBe("applied");
    }
  );

  it("keeps a state in its composite when an edge from outside names it", async () => {
    const definition =
      "stateDiagram-v2\n  state Active {\n    Running\n  }\n  Idle --> Running\n";
    const written = excalidrawToMermaid(await sceneOf(definition), {
      definition,
    }).mermaid!;
    const again = read(await sceneOf(written), written);
    expect(again.nodes.find((n) => n.id === "Running")?.parent).toBe("Active");
  });
});

describe("patchMermaid, fourth review", () => {
  const unwrapAnd =
    (ids: string[], arrow?: (e: SceneElement) => boolean) =>
    (scene: SceneElement[]) =>
      scene.filter(
        (e) =>
          !["S", "S__title", ...ids].includes(e.id) &&
          !["S__title", ...ids].includes(e.containerId ?? "") &&
          !(e.type === "arrow" && (arrow ? arrow(e) : true))
      );

  it.each([
    [
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S --> C[Mid] --> D[End]\n",
      [],
      (e: SceneElement) => e.startBinding?.elementId === "S",
    ],
    [
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  C[Start] --> D[Mid] --> S\n",
      [],
      (e: SceneElement) => e.endBinding?.elementId === "S",
    ],
    [
      "flowchart TD\n  subgraph S[Group]\n    A[One]\n  end\n  S & B[Two] --> C[Out]\n",
      ["C"],
      undefined,
    ],
    [
      "flowchart TD\n  classDef hot fill:#f96\n  subgraph S[Group]\n    A[One]\n  end\n  S:::hot --> C[Out]\n",
      ["C"],
      undefined,
    ],
  ])(
    "unwraps a subgraph leaving no mention of it: %s",
    async (d, ids, arrow) => {
      const result = await faithful(d, unwrapAnd(ids, arrow));
      expect(result.status).toBe("applied");
      expect(result.mermaid).not.toMatch(/^\s*S\b/m);
    }
  );

  it.each([
    "%%{\n  init: { 'themeVariables': { 'fontFamily': '\"Inter' } }\n}%%\nflowchart TD\n  subgraph S[Group]\n%%{\n  init: { 'themeVariables': { 'fontFamily': '\"Mono' } }\n}%%\n    D[One] --> E[Two]\n    B --> C[Three]\n  end\n  X[Out] --> B\n",
    'flowchart TD\n  accTitle: Phase "1\n  subgraph S[Group]\n    accDescr: Part "A\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
    'flowchart TD\n  accDescr {\n    Part "A\n  }\n  subgraph S[Group]\n    B --> C[Two]\n  end\n  X[Out] --> B\n',
  ])(
    "reads quotes in directives and accessibility text as no string: %s",
    async (d) => {
      const result = await faithful(d, withoutEdgeFrom("B"));
      expect(result.status).toBe("applied");
    }
  );

  it("titles an untitled subgraph with extra spaces after `subgraph`", async () => {
    const result = await faithful(
      "flowchart TD\n  subgraph  S\n    A[One]\n  end\n",
      relabel("S__title", "S", "Renamed")
    );
    expect(result.mermaid).toContain('subgraph S["Renamed"]\n');
  });

  it("draws an untitled subgraph around a node untitled", async () => {
    const definition = "flowchart TD\n  A[One]\n  B[Two]\n";
    const result = await faithful(definition, (scene) => {
      const a = scene.find((e) => e.id === "A")!;
      return [
        ...scene,
        {
          id: "drawn_group_abcdefghijklmno12345",
          type: "rectangle",
          x: a.x - 40,
          y: a.y - 40,
          width: a.width + 80,
          height: a.height + 80,
          roundness: null,
        } as SceneElement,
      ];
    });
    expect(result.status).toBe("applied");
    expect(result.mermaid).toContain('subgraph n1[" "]');
  });

  it("writes an untitled group untitled", async () => {
    const definition = 'flowchart TD\n  subgraph S[" "]\n    A[One]\n  end\n';
    const written = excalidrawToMermaid(await sceneOf(definition)).mermaid!;
    expect(written).toContain('[" "]');
    const again = read(await sceneOf(written), written);
    expect(again.groups.every((g) => !g.label)).toBe(true);
  });

  it.each([
    "end",
    "subgraph",
    "style",
    "class",
    "classDef",
    "linkStyle",
    "flowchart",
    "graph",
    "click",
  ])("adds a node labeled %s under an id that is no keyword", async (label) => {
    const result = await faithful(
      "flowchart TD\n  A[Start] --> B[Step]\n",
      (scene) => [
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
      ]
    );
    expect(result.status).toBe("applied");
  });

  it.each([
    "click-handler[Label]",
    "click[Click Button]",
    "direction[Label]",
    "direction-api[Label]",
    "accTitle-box[Label]",
    "accDescr-box[Label]",
  ])("reads %s as a node", async (first) => {
    const result = await faithful(
      `flowchart TD\n  ${first} --> B[App]\n  B --> C[Deploy]\n`,
      withoutNode("B")
    );
    expect(result.status).toBe("applied");
  });

  it("ends a slanted shape at its nearest closer", async () => {
    const d = "flowchart TD\n  A[/Step 1\\] --> B[/Step 2/]\n";
    expect((await faithful(d, relabel("A", "Step 1", "Updated"))).status).toBe(
      "applied"
    );
    const d2 =
      "flowchart TD\n  A[/Step 1\\] --> B[/Step 2/]\n  B --> C[Done]\n";
    expect((await faithful(d2, withoutNode("B"))).status).toBe("applied");
    const d3 = "flowchart TD\n  A[\\Step 1/] --> B[\\Step 2\\]\n";
    expect((await faithful(d3, relabel("A", "Step 1", "Updated"))).status).toBe(
      "applied"
    );
  });

  it.each(["A(/path/)", "A((/path/))", "A(/trap\\)"])(
    "keeps the slashes of %s made a box",
    async (a) => {
      const result = await faithful(
        `flowchart TD\n  ${a} --> B[End]\n`,
        (scene) =>
          scene.map((e) =>
            e.id === "A" ? { ...e, type: "rectangle", roundness: null } : e
          )
      );
      expect(result.status).toBe("applied");
    }
  );

  it.each(["#96;hello", "Issue #35; urgent", "#quot; x"])(
    "keeps the label %s as written",
    async (label) => {
      const result = await faithful(
        "flowchart TD\n  A[Plain] --> B[End]\n",
        relabel("A", "Plain", label)
      );
      expect(result.status).toBe("applied");
    }
  );
});

describe("sweep", () => {
  const TESTCASES = join(__dirname, "..", "testcases");
  const flowcharts = ["features", "examples"]
    .flatMap((dir) =>
      readdirSync(join(TESTCASES, dir))
        .filter((f) => f.endsWith(".mmd"))
        .map((f) => join(dir, f))
    )
    .map((file) => [file, readFileSync(join(TESTCASES, file), "utf8")])
    .filter(([, d]) =>
      /^\s*(%%\{[^]*?\}%%\s*\n|%%.*\n|---[^]*?---\n)*\s*(flowchart|graph)\b/.test(
        d
      )
    );
  it.each(flowcharts)(
    "%s",
    async (_, definition) => {
      const scene = await sceneOf(definition);
      const nodes = scene.filter(
        (e) => e.type !== "arrow" && e.type !== "text" && !e.containerId
      );
      const edits: [string, (s: SceneElement[]) => SceneElement[]][] = [
        ...nodes.map(
          (n) =>
            [
              `delete ${n.id}`,
              (s: SceneElement[]) =>
                s.filter((e) => e.id !== n.id && e.containerId !== n.id),
            ] as const
        ),
        ...scene
          .filter((e) => e.type === "arrow")
          .map(
            (a) =>
              [
                `delete arrow ${a.id}`,
                (s: SceneElement[]) =>
                  s.filter((e) => e.id !== a.id && e.containerId !== a.id),
              ] as const
          ),
        ...nodes.map(
          (n) =>
            [
              `move ${n.id}`,
              (s: SceneElement[]) =>
                s.map((e) =>
                  e.id === n.id || e.containerId === n.id
                    ? { ...e, x: e.x + 5000, y: e.y + 5000 }
                    : e
                ),
            ] as const
        ),
        ...scene
          .filter((e) => e.type === "arrow")
          .map(
            (a) =>
              [
                `dash arrow ${a.id}`,
                (s: SceneElement[]) =>
                  s.map((e) =>
                    e.id === a.id ? { ...e, strokeStyle: "dashed" } : e
                  ),
              ] as const
          ),
        ...scene
          .filter((e) => e.type === "text" && e.containerId)
          .map(
            (t) =>
              [
                `relabel ${t.containerId}`,
                (s: SceneElement[]) =>
                  s.map((e) =>
                    e.id === t.id
                      ? { ...e, text: "Edited", originalText: "Edited" }
                      : e
                  ),
              ] as const
          ),
      ];
      // (SWEEP_PAIRS=1: every two edits at once as well)
      const all = process.env.SWEEP_PAIRS
        ? edits.flatMap(([a, ea], i) =>
            edits
              .slice(i + 1)
              .map(
                ([b, eb]) =>
                  [
                    `pair ${a} + ${b}`,
                    (s: SceneElement[]) => eb(ea(s)),
                  ] as const
              )
          )
        : edits;
      const failures: string[] = [];
      for (const [name, edit] of all) {
        const after = read(edit(scene), definition);
        const result = patchMermaid(definition, read(scene, definition), after);
        if (result.status !== "applied") {
          continue;
        }
        try {
          const left = await verifyPatch(
            result.mermaid!,
            after,
            (d) => sceneOf(d),
            read
          );
          if (left.length) {
            failures.push(`${name}: ${JSON.stringify(left)}`);
          }
        } catch (error) {
          failures.push(`${name}: ${String(error).slice(0, 120)}`);
        }
      }
      expect(failures).toEqual([]);
    },
    60000
  );
});
