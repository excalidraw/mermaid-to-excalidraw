import { boundArrows, convert, texts } from "./forwardHelpers.js";

describe("C4 diagrams", () => {
  it("draws people, systems, boundaries and relations", async () => {
    const elements = await convert("c4-context");
    expect(texts(elements)).toEqual(
      expect.arrayContaining([
        "Online shop",
        "Shop company\n[ENTERPRISE]",
        "«person»\nCustomer\nBuys products",
        "«system»\nOnline shop\nCatalog, cart, checkout",
        "«system db»\nOrders\nPostgreSQL",
        "«external system»\nMail provider\nSends email",
      ])
    );
    expect(boundArrows(elements).map((a) => a.label?.text)).toEqual([
      "buys from\n[HTTPS]",
      "reads/writes",
      "sends via",
    ]);
  });

  it("keeps container technology and description", async () => {
    const elements = await convert("c4-container");
    expect(texts(elements)).toEqual(
      expect.arrayContaining([
        "«container»\nWeb app\n[TypeScript]\nPages and checkout",
        "«container db»\nOrders\n[PostgreSQL]\nOrders and customers",
        "«container queue»\nMail queue\n[RabbitMQ]\nOrder emails",
        "«external container»\nPayments\n[REST]\nCard provider",
      ])
    );
    expect(boundArrows(elements)).toHaveLength(4);
  });
});
