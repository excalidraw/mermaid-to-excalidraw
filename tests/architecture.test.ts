import { boundArrows, convert, texts } from "./forwardHelpers.js";

describe("architecture diagrams", () => {
  it("draws groups, services with their icons, a junction and bound edges", async () => {
    const elements = await convert("architecture-groups-services-junctions");
    expect(texts(elements)).toEqual([
      "API",
      "Storage",
      "Database",
      "Disk",
      "Server",
      "Gateway",
    ]);
    // one icon per group and service
    expect(elements.filter((e) => e.type === "image")).toHaveLength(6);
    // the junction
    expect(elements.filter((e) => e.type === "ellipse")).toHaveLength(1);
    expect(boundArrows(elements)).toHaveLength(4);
  });
});
