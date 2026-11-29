import { DEFAULT_FONT_SIZE } from "./constants.js";
import { GraphImageConverter } from "./converter/types/graphImage.js";
import { convertGraph } from "./diagrams/index.js";
import type { MermaidConfig } from "./interfaces.js";
import { withMermaidHints } from "./metadata.js";
import { parseDiagram } from "./parseDiagram.js";
import { normalizeLinearElementPoints } from "./utils.js";

export interface ExcalidrawConfig {
  fontSize?: number;
}

const parseMermaidToExcalidraw = async (
  definition: string,
  config?: MermaidConfig
) => {
  const fontSize =
    parseInt(config?.themeVariables?.fontSize ?? "") || DEFAULT_FONT_SIZE;
  const graph = await parseDiagram(definition, config);
  // Only font size supported for excalidraw elements. Not with
  // `graphToExcalidraw`, which would bundle every diagram type's converter.
  return withMermaidHints(
    normalizeLinearElementPoints(
      graph.type === "graphImage"
        ? GraphImageConverter.convert(graph, { fontSize })
        : await convertGraph(graph, { fontSize })
    ),
    graph.type
  );
};

export { parseMermaidToExcalidraw };
// The way back, Excalidraw -> Mermaid, is its own entry point
// (`@excalidraw/mermaid-to-excalidraw/reverse`): none of it loads with this one.
export {
  MERMAID_METADATA_VERSION,
  readMermaidMetadata,
  tagMermaidElements,
  type MermaidMetadata,
  type TagOptions,
} from "./metadata.js";
export type { MermaidConfig };
