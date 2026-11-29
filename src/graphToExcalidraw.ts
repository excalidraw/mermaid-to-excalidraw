import { ExcalidrawConfig } from "./index.js";
import { FlowchartToExcalidrawSkeletonConverter } from "./converter/types/flowchart.js";
import { GraphImageConverter } from "./converter/types/graphImage.js";
import {
  GraphImage,
  MermaidToExcalidrawResult,
  Sequence,
  Flowchart,
  Class,
  ERD,
  State,
  Gantt,
  QuadrantChart,
  Timeline,
  MindMap,
  Architecture,
  Kanban,
  C4,
  Requirement,
} from "./interfaces.js";
import { SequenceToExcalidrawSkeletonConvertor } from "./converter/types/sequence.js";
import { classToExcalidrawSkeletonConvertor } from "./converter/types/class.js";
import { erToExcalidrawSkeletonConvertor } from "./converter/types/er.js";
import { stateToExcalidrawSkeletonConvertor } from "./converter/types/state.js";
import { ganttToExcalidrawSkeletonConvertor } from "./converter/types/gantt.js";
import { quadrantToExcalidrawSkeletonConvertor } from "./converter/types/quadrant.js";
import { timelineToExcalidrawSkeletonConvertor } from "./converter/types/timeline.js";
import { mindMapToExcalidrawSkeletonConvertor } from "./converter/types/mindmap.js";
import { architectureToExcalidrawSkeletonConvertor } from "./converter/types/architecture.js";
import { kanbanToExcalidrawSkeletonConvertor } from "./converter/types/kanban.js";
import { c4ToExcalidrawSkeletonConvertor } from "./converter/types/c4.js";
import { requirementToExcalidrawSkeletonConvertor } from "./converter/types/requirement.js";
import { normalizeLinearElementPoints } from "./utils.js";
import { withMermaidHints } from "./metadata.js";

/**
 * Converts a graph with the converters of all diagram types, synchronously
 * (`parseMermaidToExcalidraw` loads each diagram type's on first use).
 */
export const graphToExcalidraw = (
  graph:
    | Flowchart
    | GraphImage
    | Sequence
    | Class
    | ERD
    | State
    | Gantt
    | QuadrantChart
    | Timeline
    | MindMap
    | Requirement
    | Architecture
    | Kanban
    | C4,
  options: ExcalidrawConfig = {}
): MermaidToExcalidrawResult => {
  const result = (() => {
    switch (graph.type) {
      case "graphImage": {
        return GraphImageConverter.convert(graph, options);
      }

      case "flowchart": {
        return FlowchartToExcalidrawSkeletonConverter.convert(graph, options);
      }

      case "sequence": {
        return SequenceToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      case "class": {
        return classToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      case "erd": {
        return erToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      case "state": {
        return stateToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      case "gantt": {
        return ganttToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      case "quadrant": {
        return quadrantToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      case "requirement": {
        return requirementToExcalidrawSkeletonConvertor.convert(graph, options);
      }
      case "c4": {
        return c4ToExcalidrawSkeletonConvertor.convert(graph, options);
      }
      case "kanban": {
        return kanbanToExcalidrawSkeletonConvertor.convert(graph, options);
      }
      case "architecture": {
        return architectureToExcalidrawSkeletonConvertor.convert(
          graph,
          options
        );
      }
      case "mindmap": {
        return mindMapToExcalidrawSkeletonConvertor.convert(graph, options);
      }
      case "timeline": {
        return timelineToExcalidrawSkeletonConvertor.convert(graph, options);
      }

      default: {
        throw new Error(
          `graphToExcalidraw: unknown graph type "${
            (graph as any).type
          }, only flowcharts are supported!"`
        );
      }
    }
  })();

  return withMermaidHints(normalizeLinearElementPoints(result), graph.type);
};
