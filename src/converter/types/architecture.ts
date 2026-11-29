import type { FileId } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/element/transform";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";

import { DEFAULT_TEXT_COLOR, NODE_BACKGROUND_COLOR } from "../../constants.js";
import type { Architecture } from "../../interfaces.js";
import { GraphConverter } from "../GraphConverter.js";

const boxId = (id: string) => `architecture-${id}`;
const GROUP_FILL = "#f8f9fa";

const svgDataURL = (svg: string) =>
  `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

/**
 * An architecture diagram: groups as boxes holding their icon and title,
 * services as icon boxes titled below, junctions as dots, edges as arrows
 * bound to what they join. Icons are images. `customData.mermaid` keeps ids,
 * kinds, icons and edge sides.
 */
export const architectureToExcalidrawSkeletonConvertor = new GraphConverter({
  converter: (chart: Architecture) => {
    const elements: ExcalidrawElementSkeleton[] = [];
    const files: BinaryFiles = {};
    const icons = new Map<string, FileId>();
    const iconFile = (svg: string) => {
      let id = icons.get(svg);
      if (!id) {
        id = `architecture-icon-${icons.size}` as FileId;
        icons.set(svg, id);
        files[id] = {
          id,
          mimeType: "image/svg+xml",
          dataURL: svgDataURL(svg) as never,
          created: 0,
        };
      }
      return id;
    };
    // Groups first (outermost first, so inner ones are drawn over them)
    const depth = (id: string | undefined): number => {
      const box = chart.boxes.find((b) => b.id === id);
      return box?.parent ? 1 + depth(box.parent) : 0;
    };
    const ordered = [
      ...chart.boxes
        .filter((b) => b.kind === "group")
        .sort((a, b) => depth(a.id) - depth(b.id)),
      ...chart.boxes.filter((b) => b.kind !== "group"),
    ];
    // Back to front: groups, the edges (over the groups' fill), then services
    const boxElements = (filter: (kind: string) => boolean) => {
      for (const box of ordered.filter((b) => filter(b.kind))) {
        const tag = {
          mermaid: {
            id: box.id,
            kind: box.kind,
            ...(box.icon ? { icon: box.icon } : {}),
          },
        };
        elements.push({
          type: box.kind === "junction" ? "ellipse" : "rectangle",
          id: boxId(box.id),
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          strokeColor: DEFAULT_TEXT_COLOR,
          backgroundColor:
            box.kind === "group"
              ? GROUP_FILL
              : box.kind === "junction"
              ? DEFAULT_TEXT_COLOR
              : NODE_BACKGROUND_COLOR,
          fillStyle: "solid",
          roundness: box.kind === "junction" ? null : { type: 3 },
          ...(box.kind === "group" ? { strokeStyle: "dashed" } : {}),
          customData: tag,
        } as ExcalidrawElementSkeleton);
        if (box.iconSvg && box.iconBounds) {
          elements.push({
            type: "image",
            x: box.iconBounds.x,
            y: box.iconBounds.y,
            width: box.iconBounds.width,
            height: box.iconBounds.height,
            status: "saved",
            fileId: iconFile(box.iconSvg),
            customData: {
              mermaid: { role: "icon", box: box.id, icon: box.icon },
            },
          } as ExcalidrawElementSkeleton);
        }
        if (box.title && box.labelPosition) {
          elements.push({
            type: "text",
            x: box.labelPosition.x,
            y: box.labelPosition.y,
            text: box.title,
            fontSize: chart.fontSize * 0.8,
            textAlign: "center",
            verticalAlign: "top",
            strokeColor: DEFAULT_TEXT_COLOR,
            customData: { mermaid: { role: "title", box: box.id } },
          } as ExcalidrawElementSkeleton);
        }
      }
    };
    boxElements((kind) => kind === "group");
    for (const edge of chart.edges) {
      const [first, ...rest] = edge.route;
      if (!first || !rest.length) {
        continue;
      }
      elements.push({
        type: "arrow",
        x: first.x,
        y: first.y,
        points: edge.route.map((p) => [p.x - first.x, p.y - first.y]),
        startArrowhead: edge.fromArrow ? "triangle" : null,
        endArrowhead: edge.toArrow ? "triangle" : null,
        strokeColor: DEFAULT_TEXT_COLOR,
        roundness: null,
        start: { id: boxId(edge.from) },
        end: { id: boxId(edge.to) },
        ...(edge.title ? { label: { text: edge.title } } : {}),
        customData: {
          mermaid: {
            role: "edge",
            fromSide: edge.fromSide,
            toSide: edge.toSide,
            ...(edge.fromGroup ? { fromGroup: true } : {}),
            ...(edge.toGroup ? { toGroup: true } : {}),
          },
        },
      } as unknown as ExcalidrawElementSkeleton);
    }
    boxElements((kind) => kind !== "group");
    return { elements, files };
  },
});
