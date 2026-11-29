import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

import { parseMermaidToExcalidraw, tagMermaidElements } from "../src/index.js";
import type { SceneElement } from "../src/reverse/common.js";

// jsdom has no canvas: Excalidraw only measures text with it
HTMLCanvasElement.prototype.getContext = function () {
  return {
    font: "",
    measureText: (text: string) => ({ width: text.length * 10 }),
  };
} as unknown as typeof HTMLCanvasElement.prototype.getContext;

/** A scene as the sketch page makes it: converted, then tagged */
export const sceneOf = async (definition: string, regenerateIds = false) => {
  const { elements } = await parseMermaidToExcalidraw(definition);
  return tagMermaidElements(
    convertToExcalidrawElements(elements as never, {
      regenerateIds,
    }) as SceneElement[]
  );
};

let fresh = 0;
const freshId = () => `pasted${++fresh}xxxxxxxxxxxxxxxxx`;

/** What Excalidraw's duplicate does: fresh ids, customData copied verbatim, moved */
export const duplicate = (
  scene: SceneElement[],
  element: SceneElement,
  dx = 400
) => {
  const copy = { ...element, id: freshId(), x: element.x + dx };
  const out = [...scene, copy];
  const text = scene.find(
    (e) => e.type === "text" && e.containerId === element.id
  );
  if (text) {
    const textCopy = {
      ...text,
      id: freshId(),
      x: text.x + dx,
      containerId: copy.id,
    };
    copy.boundElements = [{ id: textCopy.id, type: "text" }];
    out.push(textCopy);
  }
  return out;
};
