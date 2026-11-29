import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/element/transform";

import { DEFAULT_TEXT_COLOR, NODE_BACKGROUND_COLOR } from "../../constants.js";
import type { Kanban } from "../../interfaces.js";
import { GraphConverter } from "../GraphConverter.js";

const COLUMN_FILL = "#f1f3f5";
const MUTED = "#868e96";
// Mermaid's priorities, as the color of a card's outline
const PRIORITY_COLORS: Record<string, string> = {
  "very high": "#c92a2a",
  high: "#e03131",
  low: "#1971c2",
  "very low": "#74c0fc",
};

/**
 * A kanban board: a filled box per column titled at its top, a card per item
 * (its label bound to it; its ticket and assignee grouped with it, so they move
 * along), outlined in its priority's color. `customData.mermaid` keeps ids and
 * metadata.
 */
export const kanbanToExcalidrawSkeletonConvertor = new GraphConverter({
  converter: (board: Kanban) => {
    const elements: ExcalidrawElementSkeleton[] = [];
    const small = Math.round(board.fontSize * 0.7);
    for (const column of board.columns) {
      elements.push({
        type: "rectangle",
        id: `kanban-${column.id}`,
        x: column.x,
        y: column.y,
        width: column.width,
        height: column.height,
        backgroundColor: COLUMN_FILL,
        fillStyle: "solid",
        strokeColor: COLUMN_FILL,
        roundness: { type: 3 },
        customData: { mermaid: { id: column.id, kind: "column" } },
      } as ExcalidrawElementSkeleton);
      elements.push({
        type: "text",
        x: column.x + 12,
        y: column.y + 8,
        text: column.label,
        fontSize: board.fontSize * 0.8,
        strokeColor: DEFAULT_TEXT_COLOR,
        customData: { mermaid: { role: "title", box: column.id } },
      } as ExcalidrawElementSkeleton);
    }
    for (const card of board.cards) {
      const group = `kanban-card-${card.id}`;
      const meta = [card.ticket, card.assigned].filter(Boolean).join("  ·  ");
      elements.push({
        type: "rectangle",
        id: `kanban-${card.id}`,
        x: card.x,
        y: card.y,
        width: card.width,
        height: card.height,
        backgroundColor: NODE_BACKGROUND_COLOR,
        fillStyle: "solid",
        strokeColor:
          PRIORITY_COLORS[(card.priority ?? "").toLowerCase()] ??
          DEFAULT_TEXT_COLOR,
        strokeWidth: card.priority ? 2 : 1,
        roundness: { type: 3 },
        groupIds: [group],
        label: {
          text: card.label,
          fontSize: board.fontSize * 0.7,
          textAlign: "left",
          verticalAlign: meta ? "top" : "middle",
        },
        customData: {
          mermaid: {
            id: card.id,
            kind: "card",
            ...(card.ticket ? { ticket: card.ticket } : {}),
            ...(card.priority ? { priority: card.priority } : {}),
            ...(card.assigned ? { assigned: card.assigned } : {}),
          },
        },
      } as ExcalidrawElementSkeleton);
      if (meta) {
        elements.push({
          type: "text",
          x: card.x + 10,
          y: card.y + card.height - small - 10,
          text: meta,
          fontSize: small,
          strokeColor: MUTED,
          groupIds: [group],
          customData: { mermaid: { role: "meta", box: card.id } },
        } as ExcalidrawElementSkeleton);
      }
    }
    return { elements };
  },
});
