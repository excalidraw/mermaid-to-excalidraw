import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/element/transform";

import { DEFAULT_TEXT_COLOR, NODE_BACKGROUND_COLOR } from "../../constants.js";
import type { Requirement } from "../../interfaces.js";
import { GraphConverter } from "../GraphConverter.js";
import {
  transformToExcalidrawArrowSkeleton,
  transformToExcalidrawTextSkeleton,
} from "../transformToExcalidrawSkeleton.js";

const boxId = (id: string) => `requirement-${id}`;

/**
 * A requirement diagram: a box per requirement or element holding its
 * stereotype, name, a divider and a row per field, and a dashed arrow per
 * relationship bound to the boxes it joins, labelled «type».
 * `customData.mermaid` keeps each box's id and kind and each text's role.
 */
export const requirementToExcalidrawSkeletonConvertor = new GraphConverter({
  converter: (chart: Requirement) => {
    const elements: ExcalidrawElementSkeleton[] = [];
    for (const arrow of chart.arrows) {
      elements.push({
        ...transformToExcalidrawArrowSkeleton(arrow),
        ...(arrow.src ? { start: { id: boxId(arrow.src) } } : {}),
        ...(arrow.dst ? { end: { id: boxId(arrow.dst) } } : {}),
        customData: { mermaid: { role: "relation", relation: arrow.relation } },
      } as ExcalidrawElementSkeleton);
    }
    for (const box of chart.boxes) {
      elements.push({
        type: "rectangle",
        id: boxId(box.id),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        backgroundColor: NODE_BACKGROUND_COLOR,
        strokeColor: DEFAULT_TEXT_COLOR,
        roundness: { type: 3 },
        customData: { mermaid: { id: box.id, kind: box.kind } },
      } as ExcalidrawElementSkeleton);
      if (box.dividerY !== undefined) {
        elements.push({
          type: "line",
          x: box.x,
          y: box.dividerY,
          points: [
            [0, 0],
            [box.width, 0],
          ],
          strokeColor: DEFAULT_TEXT_COLOR,
          customData: { mermaid: { role: "divider" } },
        } as unknown as ExcalidrawElementSkeleton);
      }
    }
    for (const text of chart.texts) {
      elements.push({
        ...transformToExcalidrawTextSkeleton(text),
        customData: {
          mermaid: {
            role: text.role,
            box: text.box,
            ...(text.key ? { key: text.key } : {}),
          },
        },
      } as ExcalidrawElementSkeleton);
    }
    return { elements };
  },
});
