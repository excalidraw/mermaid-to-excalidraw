import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

import { parseMermaidToExcalidraw } from "../src/index.js";
import { diffGraphs, excalidrawToMermaid } from "../src/reverse/index.js";

// jsdom has no canvas: Excalidraw only measures text with it
HTMLCanvasElement.prototype.getContext = function () {
  return {
    font: "",
    measureText: (text: string) => ({ width: text.length * 10 }),
  };
} as unknown as typeof HTMLCanvasElement.prototype.getContext;

const TESTCASES = join(__dirname, "../testcases");
const REVERSIBLE =
  /^(flowchart|state|class|erd|sequence|quadrant|timeline|mindmap|requirement|architecture|kanban|c4)-/;

const toScene = async (definition: string) => {
  const { elements } = await parseMermaidToExcalidraw(definition);
  return convertToExcalidrawElements(elements as never, {
    regenerateIds: false,
  });
};

// Every reversible feature case, and the whole diagrams models wrote (examples/)
const cases = ["features", "examples"].flatMap((dir) =>
  readdirSync(join(TESTCASES, dir))
    .filter((file) => REVERSIBLE.test(file) && file.endsWith(".mmd"))
    .map((file) => `${dir}/${file}`)
);

describe("excalidrawToMermaid round trip", () => {
  it.each(cases)(
    "%s: Mermaid -> Excalidraw -> Mermaid is a fixed point",
    async (file) => {
      const definition = readFileSync(join(TESTCASES, file), "utf8");
      const scene = await toScene(definition);
      if (scene.length === 1 && scene[0].type === "image") {
        // The import fell back to an image: nothing to read back (an
        // architecture diagram's icons are images too, among its shapes)
        return;
      }
      const first = excalidrawToMermaid(scene, { definition });
      expect(first.mermaid).toBeTruthy();
      // Nothing the converter drew is left over: every text and arrow was read
      expect(first.notes).toEqual([]);
      const again = excalidrawToMermaid(await toScene(first.mermaid!), {
        definition: first.mermaid!,
      });
      expect(diffGraphs(first.graph!, again.graph!)).toEqual([]);
      expect(again.mermaid).toBe(first.mermaid);
    }
  );
});
