import { parseMermaidToExcalidraw } from "../src/index.js";
import { getTestCase } from "../testcases/testcases.ts";

const convert = async (id: string) =>
  (await parseMermaidToExcalidraw(getTestCase(id).definition))
    .elements as any[];

/** Every text in the scene: container labels and free text */
const texts = (elements: any[]) =>
  elements
    .map((e) => e.label?.text ?? (e.type === "text" ? e.text : null))
    .filter((text): text is string => typeof text === "string");

const arrows = (elements: any[]) => elements.filter((e) => e.type === "arrow");

/** Arrows bound at both ends, to elements in the scene */
const boundArrows = (elements: any[]) => {
  const ids = new Set(elements.map((e) => e.id));
  return arrows(elements).filter(
    (a) => ids.has(a.start?.id) && ids.has(a.end?.id)
  );
};

export { arrows, boundArrows, convert, texts };
