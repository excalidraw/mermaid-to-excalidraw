import { parseMermaidToExcalidraw } from "../src/index.js";

describe("flowchart parallel edges", () => {
  it("gives each edge between the same nodes its own arrow", async () => {
    const { elements } = await parseMermaidToExcalidraw(
      "flowchart TD\n  A --> B\n  A -.-> B\n  A ==> B\n"
    );
    const arrows = elements.filter((e) => e.type === "arrow");
    expect(arrows.map((e) => e.id)).toEqual(["A_B", "A_B_1", "A_B_2"]);
  });
});
