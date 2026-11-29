import { arrows, convert, texts } from "./forwardHelpers.js";

describe("kanban boards", () => {
  it("draws columns, cards and their metadata", async () => {
    const elements = await convert("kanban-metadata");
    expect(texts(elements)).toEqual([
      "Todo",
      "In progress",
      "Done",
      "Write the spec",
      "PROJ-12  ·  alice",
      "Pick a logo",
      "Login page",
      "bob",
      "Set up CI",
      "PROJ-3",
      "Kickoff",
    ]);
    expect(arrows(elements)).toHaveLength(0);
  });

  it("puts each card inside its column", async () => {
    const elements = await convert("kanban-metadata");
    const card = elements.find((e) => e.label?.text === "Login page");
    const column = elements.find((e) => e.id === "kanban-doing");
    expect(column).toBeDefined();
    expect(card.x).toBeGreaterThanOrEqual(column.x);
    expect(card.x + card.width).toBeLessThanOrEqual(column.x + column.width);
  });
});
