import { boundArrows, convert, texts } from "./forwardHelpers.js";

describe("mindmaps", () => {
  it("draws every node as a shape and every branch as a bound arrow", async () => {
    const elements = await convert("mindmap-basic");
    expect(texts(elements)).toEqual([
      "Root",
      "A",
      "A1",
      "A2",
      "B",
      "C",
      "C1",
      "C1a",
    ]);
    // a tree: one branch fewer than nodes, each bound at both ends
    expect(boundArrows(elements)).toHaveLength(7);
  });

  it("keeps the node shapes", async () => {
    const elements = await convert("mindmap-shapes");
    const shapeOf = (label: string) =>
      elements.find((e) => e.label?.text === label)?.type;
    expect(shapeOf("Project")).toBe("ellipse"); // ((circle))
    expect(shapeOf("Build")).toBe("rectangle"); // [square]
    expect(shapeOf("Risks")).toBe("ellipse"); // ))bang((
    expect(shapeOf("Ideas")).toBe("ellipse"); // )cloud(
    expect(shapeOf("Release")).toBe("diamond"); // {{hexagon}}
    expect(boundArrows(elements)).toHaveLength(9);
  });
});
