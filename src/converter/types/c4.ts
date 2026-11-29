import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/element/transform";

import { DEFAULT_TEXT_COLOR, NODE_BACKGROUND_COLOR } from "../../constants.js";
import type { C4 } from "../../interfaces.js";
import { GraphConverter } from "../GraphConverter.js";
import { measureLabelLineWidthAtFontSize } from "../helpers.js";

const MUTED = "#868e96";
const id = (alias: string) => `c4-${alias}`;

/**
 * A C4 diagram: each person, system, container or component a box labelled
 * «stereotype», name, [technology] and description (people with a head),
 * external ones dashed; boundaries dashed boxes titled [TYPE]; relationships
 * arrows bound to what they join, labelled with their name and [technology].
 * `customData.mermaid` keeps aliases, kinds and types.
 */
export const c4ToExcalidrawSkeletonConvertor = new GraphConverter({
  converter: (chart: C4) => {
    const elements: ExcalidrawElementSkeleton[] = [];
    const small = Math.round(chart.fontSize * 0.7);
    for (const b of chart.boundaries) {
      elements.push({
        type: "rectangle",
        id: id(b.id),
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        strokeColor: MUTED,
        strokeStyle: "dashed",
        backgroundColor: "transparent",
        roundness: { type: 3 },
        customData: { mermaid: { id: b.id, kind: "boundary", type: b.type } },
      } as ExcalidrawElementSkeleton);
      // Top right, as Pele titles it: clear of the arrows entering from above
      const title = `${b.label}\n[${b.type}]`;
      const titleWidth = Math.max(
        ...title
          .split("\n")
          .map((line) => measureLabelLineWidthAtFontSize(line, small))
      );
      elements.push({
        type: "text",
        x: b.x + b.width - 14 - titleWidth,
        y: b.y + 10,
        text: title,
        textAlign: "right",
        fontSize: small,
        strokeColor: DEFAULT_TEXT_COLOR,
        customData: { mermaid: { role: "title", box: b.id } },
      } as ExcalidrawElementSkeleton);
    }
    for (const r of chart.rels) {
      const [first, ...rest] = r.route;
      if (!first || !rest.length) {
        continue;
      }
      const label = [r.label, r.techn ? `[${r.techn}]` : ""]
        .filter(Boolean)
        .join("\n");
      elements.push({
        type: "arrow",
        x: first.x,
        y: first.y,
        points: r.route.map((p) => [p.x - first.x, p.y - first.y]),
        startArrowhead: r.type === "birel" ? "triangle" : null,
        endArrowhead: "triangle",
        strokeColor: DEFAULT_TEXT_COLOR,
        start: { id: id(r.from) },
        end: { id: id(r.to) },
        ...(label ? { label: { text: label, fontSize: small } } : {}),
        customData: {
          mermaid: {
            role: "rel",
            type: r.type,
            ...(r.descr ? { descr: r.descr } : {}),
          },
        },
      } as unknown as ExcalidrawElementSkeleton);
    }
    for (const s of chart.shapes) {
      const external = s.kind.startsWith("external");
      const person = s.kind.includes("person");
      const head = person ? Math.min(26, s.height / 3) : 0;
      const text = [
        s.stereotype ?? `«${s.kind.replace(/_/g, " ")}»`,
        s.label,
        s.techn ? `[${s.techn}]` : "",
        s.descr ?? "",
      ]
        .filter(Boolean)
        .join("\n");
      elements.push({
        type: "rectangle",
        id: id(s.id),
        x: s.x,
        y: s.y + head / 2,
        width: s.width,
        height: s.height - head / 2,
        strokeColor: DEFAULT_TEXT_COLOR,
        backgroundColor: NODE_BACKGROUND_COLOR,
        ...(external ? { strokeStyle: "dashed" } : {}),
        roundness: { type: 3 },
        label: { text, fontSize: small },
        customData: { mermaid: { id: s.id, kind: s.kind } },
      } as ExcalidrawElementSkeleton);
      if (person) {
        elements.push({
          type: "ellipse",
          x: s.x + s.width / 2 - head / 2,
          y: s.y - head / 2,
          width: head,
          height: head,
          strokeColor: DEFAULT_TEXT_COLOR,
          backgroundColor: NODE_BACKGROUND_COLOR,
          fillStyle: "solid",
          customData: { mermaid: { role: "head", box: s.id } },
        } as ExcalidrawElementSkeleton);
      }
    }
    if (chart.title) {
      const left = Math.min(
        ...chart.shapes.map((s) => s.x),
        ...chart.boundaries.map((b) => b.x)
      );
      const top = Math.min(
        ...chart.shapes.map((s) => s.y),
        ...chart.boundaries.map((b) => b.y)
      );
      elements.push({
        type: "text",
        x: left,
        y: top - chart.fontSize * 2.5,
        text: chart.title,
        fontSize: chart.fontSize,
        strokeColor: DEFAULT_TEXT_COLOR,
        customData: { mermaid: { role: "title" } },
      } as ExcalidrawElementSkeleton);
    }
    return { elements };
  },
});
