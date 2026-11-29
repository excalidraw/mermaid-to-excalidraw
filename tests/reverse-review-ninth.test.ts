/**
 * Probes from the ninth review of the way back. Where this index can't
 * tell how Mermaid reads a line (a comment inside a string left open, a
 * string beside a multiline `@{`, text opening again after its `}`,
 * `accDescr { }end; direction`), the patch refuses the definition; it is
 * never `applied` for an edit made wrongly.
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

const patchOf = async (
  definition: string,
  edit: (scene: SceneElement[]) => SceneElement[]
) => {
  const scene = await sceneOf(definition);
  const after = read(edit(scene), definition);
  const result = patchMermaid(definition, read(scene, definition), after);
  const left =
    result.mermaid && result.status !== "unchanged"
      ? await verifyPatch(result.mermaid, after, (d) => sceneOf(d), read)
      : [];
  return { result, left };
};

const withoutEdgeFrom = (id: string) => (scene: SceneElement[]) =>
  scene.filter(
    (e) => !(e.type === "arrow" && e.startBinding?.elementId === id)
  );

const withoutEdge = (from: string, to: string) => (scene: SceneElement[]) =>
  scene.filter(
    (e) =>
      !(
        e.type === "arrow" &&
        e.startBinding?.elementId === from &&
        e.endBinding?.elementId === to
      )
  );

const relabel =
  (container: string, from: string, to: string) => (scene: SceneElement[]) =>
    scene.map((e) =>
      e.type === "text" && e.containerId === container && e.text === from
        ? { ...e, text: to, originalText: to }
        : e
    );

describe("patchMermaid, ninth review", () => {
  it.each([
    // MF-52: a string ending inside a multiline `@{ }`
    'flowchart TD\n  subgraph S[Group]\n    K[Keep] --> b\n    X@{      label: "first\n      second"\n      icon: "fa:user"\n      pos:\n        b\n    }\n  end\n  b --> c[Two]\n',
    'flowchart TD\n  subgraph S[Group]\n    A@{      label: "first\n      second"\n      note: |\n        end\n    }\n    K[Keep] --> B\n  end\n  B --> C[Two]\n',
    // MF-53: a comment with a quote inside a string left open
    'flowchart TD\n  subgraph S[Group]\n    A["first\n      %% "a]\n      x; end; y"]\n    K[Keep] --> B\n  end\n  B --> C[Two]\n',
    'flowchart TD\n  subgraph S[Group]\n    A@{\n      label: "first\n      %% "}; end; {\n      second"\n    }\n    K[Keep] --> B\n  end\n  B --> C[Two]\n',
    // MF-54: text opening again after a multiline `@{ }`'s `}`
    "flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n    A@{\n      shape: rect\n    }; accTitle: item's \"title\n  end\n  accTitle: other's \"title\n  B --> C[Two]\n",
    "flowchart TD\n  subgraph S[Group]\n    K[Keep] --> B\n    A@{\n      shape: rect\n    } -- user@{host --> X[End]\n  end\n  D{Check}\n  B --> C[Two]\n",
  ])(
    "refuses rather than eject a node from its subgraph: %s",
    async (definition) => {
      const { result, left } = await patchOf(definition, withoutEdgeFrom("K"));
      expect(result.status).toBe("unsupported");
      expect(left).toEqual([]);
    }
  );

  // MF-55: `accDescr { }end;` and then a direction
  const ghost =
    'flowchart TD\n  subgraph S[Group]\n    A[Start]\naccDescr { hello }end; X[Ghost] --> B["direction LR"]\n  B --> C[Three]\n';
  it("refuses relabeling a node Mermaid reads as a direction", async () => {
    const { result } = await patchOf(ghost, relabel("B", "B", "Updated"));
    expect(result.status).not.toBe("applied");
  });
  it("refuses deleting an edge beside one", async () => {
    const { result } = await patchOf(ghost, withoutEdge("B", "C"));
    expect(result.status).toBe("unsupported");
  });

  // MF-56: dashes in a leading multiline directive open no front matter
  it("reads a subgraph after a multiline directive with dashes", async () => {
    const definition =
      "%%{a\n  ---\n---\n}%%\nflowchart TD\n  subgraph S[Group]\n    accDescr {\n  ---\n    }\n    %% }%% X\n    K[Keep] --> B\n  end\n  B --> C[Two]\n";
    const { result, left } = await patchOf(definition, withoutEdgeFrom("K"));
    expect(result.status).toBe("applied");
    expect(left).toEqual([]);
  });
  it("relabels after a multiline directive with dashes", async () => {
    const definition =
      "%%{a\n  ---\n---\n}%%\nflowchart TD\n  A[One] --> B[Two]\n";
    const { result, left } = await patchOf(
      definition,
      relabel("A", "One", "Updated")
    );
    expect(result.status).toBe("applied");
    expect(left).toEqual([]);
  });
});
