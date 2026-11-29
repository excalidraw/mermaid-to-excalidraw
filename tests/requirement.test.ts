import { boundArrows, convert, texts } from "./forwardHelpers.js";

describe("requirement diagrams", () => {
  it("draws each requirement and element with its fields as text", async () => {
    const elements = await convert("requirement-basic");
    const all = texts(elements);
    expect(all).toEqual(
      expect.arrayContaining([
        "«Requirement»",
        "session_timeout",
        "R1",
        "High",
        "Test",
        "«Functional Requirement»",
        "logout",
        "«Element»",
        "auth_service",
        "service",
        "docs/auth.md",
      ])
    );
    expect(all).toContain("A session expires after 30\nminutes idle.");
  });

  it("draws each relation as a bound, labelled arrow", async () => {
    const elements = await convert("requirement-kinds-and-relations");
    expect(boundArrows(elements).map((a) => a.label?.text)).toEqual([
      "«contains»",
      "«refines»",
      "«traces»",
      "«copies»",
      "«verifies»",
    ]);
    expect(texts(elements)).toEqual(
      expect.arrayContaining([
        "«Interface Requirement»",
        "«Performance Requirement»",
        "«Physical Requirement»",
        "«Design Constraint»",
      ])
    );
  });
});
