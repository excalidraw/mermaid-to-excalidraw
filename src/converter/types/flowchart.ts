import { GraphConverter } from "../GraphConverter.js";
import type {
  ExcalidrawElementSkeleton,
  ValidLinearElement,
} from "@excalidraw/excalidraw/element/transform";
import type { LocalPoint, Radians } from "@excalidraw/excalidraw/math/types";

const localPoint = (x: number, y: number) => [x, y] as LocalPoint;

import {
  getText,
  computeExcalidrawVertexStyle,
  computeExcalidrawVertexLabelStyle,
  computeExcalidrawArrowType,
  createTitleBandElement,
  getElbowArrowProps,
} from "../helpers.js";
import { VERTEX_TYPE, Flowchart } from "../../interfaces.js";
import { isOrthogonalRoute } from "../../pele/svg.js";
import { transformToExcalidrawLineSkeleton } from "../transformToExcalidrawSkeleton.js";
import {
  DEFAULT_FONT_SIZE,
  DEFAULT_TEXT_COLOR,
  NODE_BACKGROUND_COLOR,
} from "../../constants.js";

const SUBGRAPH_LABEL_HORIZONTAL_PADDING = 32;
const SUBGRAPH_LABEL_WIDTH_RATIO = 0.62;
const VERTEX_LABEL_HORIZONTAL_PADDING = 12;
const MIN_VERTEX_LABEL_FONT_SIZE = 12;
const EXCALIDRAW_LINE_HEIGHT = 1.25;
const EXCALIDRAW_BOUND_TEXT_PADDING = 5;
// a swimlane's title in a header column on its side reads upwards
const LANE_TITLE_ANGLE = ((3 * Math.PI) / 2) as Radians;

const estimateLabelWidth = (text: string, fontSize: number) => {
  const longestLineLength = Math.max(
    ...text.split("\n").map((line) => line.length)
  );

  return Math.max(
    20,
    Math.ceil(longestLineLength * fontSize * SUBGRAPH_LABEL_WIDTH_RATIO)
  );
};

type VerticalExpansion = {
  y: number;
  amount: number;
};

type RoutePoint = { x: number; y: number };
type SubGraphHorizontalLayout = {
  x: number;
  width: number;
  leftExpansion: number;
  rightExpansion: number;
};

const getElementBounds = (element: ExcalidrawElementSkeleton) => ({
  x: element.x ?? 0,
  y: element.y ?? 0,
  width: element.width || 0,
  height: element.height || 0,
});

const getElementCenter = (element: ExcalidrawElementSkeleton): RoutePoint => {
  const { x, y, width, height } = getElementBounds(element);
  return { x: x + width / 2, y: y + height / 2 };
};

const isPointInsideElement = (
  point: RoutePoint,
  element: ExcalidrawElementSkeleton
) => {
  const { x, y, width, height } = getElementBounds(element);
  return (
    point.x >= x &&
    point.x <= x + width &&
    point.y >= y &&
    point.y <= y + height
  );
};

const getElementBoundaryPoint = (
  element: ExcalidrawElementSkeleton,
  target: RoutePoint
): RoutePoint => {
  const center = getElementCenter(element);
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const halfWidth = (element.width || 0) / 2;
  const halfHeight = (element.height || 0) / 2;
  const scale = Math.min(
    dx ? halfWidth / Math.abs(dx) : Number.POSITIVE_INFINITY,
    dy ? halfHeight / Math.abs(dy) : Number.POSITIVE_INFINITY
  );

  if (!Number.isFinite(scale)) {
    return center;
  }

  return {
    x: center.x + dx * scale,
    y: center.y + dy * scale,
  };
};

const attachRouteToElement = (
  routePoints: RoutePoint[],
  element: ExcalidrawElementSkeleton,
  endpoint: "start" | "end",
  fallbackTarget: RoutePoint
) => {
  const orderedPoints =
    endpoint === "start" ? routePoints : routePoints.slice().reverse();
  const firstOutsideIndex = orderedPoints.findIndex(
    (point) => !isPointInsideElement(point, element)
  );

  if (firstOutsideIndex === -1) {
    const adjustedPoints = [...orderedPoints];
    adjustedPoints[0] = getElementBoundaryPoint(element, fallbackTarget);
    return endpoint === "start" ? adjustedPoints : adjustedPoints.reverse();
  }

  const adjustedPoints = [
    getElementBoundaryPoint(element, orderedPoints[firstOutsideIndex]),
    ...orderedPoints.slice(firstOutsideIndex),
  ];

  return endpoint === "start" ? adjustedPoints : adjustedPoints.reverse();
};

/**
 * `attachRouteToElement` for an orthogonal route, keeping it orthogonal: its
 * end leg is run on, or cut short, along its axis to the element's side.
 * Undefined if the leg misses the element, or would have to turn back to
 * reach it (the element grew past the leg's corner).
 */
const attachOrthogonalRouteToElement = (
  routePoints: RoutePoint[],
  element: ExcalidrawElementSkeleton,
  endpoint: "start" | "end"
) => {
  const orderedPoints =
    endpoint === "start" ? routePoints : routePoints.slice().reverse();
  const [end, next] = orderedPoints;
  const { x, y, width, height } = getElementBounds(element);
  const vertical = Math.abs(end.x - next.x) < 0.5;
  const [acrossMin, acrossMax] = vertical ? [x, x + width] : [y, y + height];
  const [alongMin, alongMax] = vertical ? [y, y + height] : [x, x + width];
  const across = vertical ? end.x : end.y;
  const nextAlong = vertical ? next.y : next.x;
  if (across < acrossMin || across > acrossMax) {
    return undefined;
  }
  const along =
    nextAlong <= alongMin
      ? alongMin
      : nextAlong >= alongMax
      ? alongMax
      : undefined;
  if (along === undefined) {
    return undefined;
  }

  const adjustedPoints = [
    vertical ? { ...end, y: along } : { ...end, x: along },
    ...orderedPoints.slice(1),
  ];
  return endpoint === "start" ? adjustedPoints : adjustedPoints.reverse();
};

/**
 * An orthogonal route's points moved right by `startOffset` at its start and
 * `endOffset` at its end, keeping it orthogonal: the points up to its longest
 * horizontal segment move with its start, the rest with its end, and that
 * segment takes up the difference. A route without one gets a horizontal jog
 * halfway along its longest segment.
 */
const offsetOrthogonalRoute = (
  routePoints: RoutePoint[],
  startOffset: number,
  endOffset: number
) => {
  let points = routePoints;
  const getLongestSegment = (horizontal: boolean) => {
    let longest = -1;
    for (let index = 0; index < points.length - 1; index++) {
      const [from, to] = [points[index], points[index + 1]];
      const isHorizontal = Math.abs(from.y - to.y) < 0.5;
      if (
        (!horizontal || isHorizontal) &&
        (longest === -1 ||
          Math.hypot(to.x - from.x, to.y - from.y) >
            Math.hypot(
              points[longest + 1].x - points[longest].x,
              points[longest + 1].y - points[longest].y
            ))
      ) {
        longest = index;
      }
    }
    return longest;
  };

  let split =
    startOffset === endOffset ? points.length : getLongestSegment(true);
  if (split === -1) {
    const index = getLongestSegment(false);
    const [from, to] = [points[index], points[index + 1]];
    const middle = (from.y + to.y) / 2;
    points = [
      ...points.slice(0, index + 1),
      { x: from.x, y: middle },
      { x: to.x, y: middle },
      ...points.slice(index + 1),
    ];
    split = index + 1;
  }
  return points.map((point, index) => ({
    ...point,
    x: point.x + (index <= split ? startOffset : endOffset),
  }));
};

const computeSubGraphHorizontalLayouts = (graph: Flowchart, fontSize: number) =>
  new Map<string, SubGraphHorizontalLayout>(
    graph.subGraphs.map((subGraph) => {
      const estimatedTextWidth = estimateLabelWidth(
        getText(subGraph),
        fontSize
      );
      // (a swimlane's title is in its header, Pele sized)
      const minWidth = subGraph.laneHeader
        ? 0
        : estimatedTextWidth + SUBGRAPH_LABEL_HORIZONTAL_PADDING * 2;
      const width = Math.max(subGraph.width, minWidth);
      const x = subGraph.x - (width - subGraph.width) / 2;

      return [
        subGraph.id,
        {
          x,
          width,
          leftExpansion: subGraph.x - x,
          rightExpansion: x + width - (subGraph.x + subGraph.width),
        },
      ];
    })
  );

const computeHorizontalOffsets = (
  graph: Flowchart,
  layouts: ReadonlyMap<string, SubGraphHorizontalLayout>
) => {
  const parentById = new Map<string, string>();
  graph.subGraphs.forEach((subGraph) => {
    subGraph.nodeIds.forEach((nodeId) => parentById.set(nodeId, subGraph.id));
  });

  const allIds = [
    ...Object.keys(graph.vertices),
    ...graph.subGraphs.map((subGraph) => subGraph.id),
  ];
  const getRootId = (id: string) => {
    const visited = new Set<string>();
    let rootId = id;
    while (parentById.has(rootId) && !visited.has(rootId)) {
      visited.add(rootId);
      rootId = parentById.get(rootId)!;
    }
    return rootId;
  };
  const componentMembers = new Map<string, string[]>();
  allIds.forEach((id) => {
    const rootId = getRootId(id);
    const members = componentMembers.get(rootId) || [];
    members.push(id);
    componentMembers.set(rootId, members);
  });

  const offsets = new Map(allIds.map((id) => [id, 0]));
  graph.subGraphs.forEach((subGraph) => {
    if (parentById.has(subGraph.id) || !getText(subGraph).includes("\n")) {
      return;
    }

    const layout = layouts.get(subGraph.id);
    if (!layout || (!layout.leftExpansion && !layout.rightExpansion)) {
      return;
    }

    const sourceCenter = subGraph.x + subGraph.width / 2;
    componentMembers.forEach((members, componentId) => {
      if (componentId === subGraph.id) {
        return;
      }

      const componentSubGraph = graph.subGraphs.find(
        (candidate) => candidate.id === componentId
      );
      const componentVertex = graph.vertices[componentId];
      const componentCenter = componentSubGraph
        ? componentSubGraph.x + componentSubGraph.width / 2
        : componentVertex
        ? componentVertex.x + componentVertex.width / 2
        : sourceCenter;
      const shift =
        componentCenter < sourceCenter
          ? -layout.leftExpansion
          : layout.rightExpansion;

      members.forEach((id) => offsets.set(id, (offsets.get(id) || 0) + shift));
    });
  });

  return offsets;
};

const getSubGraphChildTop = (
  graph: Flowchart,
  subGraphId: string,
  nodeIds: string[]
) => {
  return Math.min(
    ...nodeIds.map((nodeId) => {
      const vertex = graph.vertices[nodeId];
      if (vertex) {
        return vertex.y;
      }

      return (
        graph.subGraphs.find(
          (candidate) => candidate.id === nodeId && candidate.id !== subGraphId
        )?.y ?? Number.POSITIVE_INFINITY
      );
    })
  );
};

const getSubGraphRequiredHeaderHeight = (text: string, fontSize: number) => {
  const lineCount = text.split("\n").length;
  if (lineCount < 2) {
    return 0;
  }

  return Math.ceil(
    lineCount * fontSize * EXCALIDRAW_LINE_HEIGHT +
      EXCALIDRAW_BOUND_TEXT_PADDING * 2
  );
};

const computeVerticalExpansions = (graph: Flowchart, fontSize: number) => {
  const expansions: VerticalExpansion[] = [];

  graph.subGraphs.forEach((subGraph) => {
    const requiredHeaderHeight = subGraph.laneHeader
      ? 0
      : getSubGraphRequiredHeaderHeight(getText(subGraph), fontSize);
    if (!requiredHeaderHeight) {
      return;
    }

    const childTop = getSubGraphChildTop(graph, subGraph.id, subGraph.nodeIds);
    if (!Number.isFinite(childTop)) {
      return;
    }

    const amount = Math.ceil(requiredHeaderHeight - (childTop - subGraph.y));
    if (amount <= 0) {
      return;
    }

    const expansionAtSamePosition = expansions.find(
      (expansion) => Math.abs(expansion.y - childTop) < 0.5
    );
    if (expansionAtSamePosition) {
      expansionAtSamePosition.y = Math.min(expansionAtSamePosition.y, childTop);
      expansionAtSamePosition.amount = Math.max(
        expansionAtSamePosition.amount,
        amount
      );
      return;
    }

    expansions.push({ y: childTop, amount });
  });

  return expansions.sort((left, right) => left.y - right.y);
};

const getVerticalOffset = (expansions: VerticalExpansion[], y: number) =>
  expansions.reduce(
    (offset, expansion) =>
      expansion.y <= y ? offset + expansion.amount : offset,
    0
  );

const computeSubGraphLayouts = (
  graph: Flowchart,
  expansions: VerticalExpansion[],
  fontSize: number
) => {
  const layouts = new Map<string, { y: number; height: number }>();
  const subGraphsById = new Map(
    graph.subGraphs.map((subGraph) => [subGraph.id, subGraph])
  );

  const computeLayout = (subGraphId: string) => {
    const existing = layouts.get(subGraphId);
    if (existing) {
      return existing;
    }

    const subGraph = subGraphsById.get(subGraphId);
    if (!subGraph) {
      return null;
    }

    const y = subGraph.y + getVerticalOffset(expansions, subGraph.y);
    const minHeight = subGraph.laneHeader
      ? 0
      : getSubGraphRequiredHeaderHeight(getText(subGraph), fontSize);
    let bottom = y + Math.max(subGraph.height, minHeight);

    subGraph.nodeIds.forEach((nodeId) => {
      const vertex = graph.vertices[nodeId];
      if (vertex) {
        const childBottom =
          vertex.y + getVerticalOffset(expansions, vertex.y) + vertex.height;
        if (childBottom > bottom) {
          bottom = childBottom + EXCALIDRAW_BOUND_TEXT_PADDING * 2;
        }
        return;
      }

      if (nodeId === subGraphId) {
        return;
      }
      const childLayout = computeLayout(nodeId);
      if (childLayout && childLayout.y + childLayout.height > bottom) {
        bottom =
          childLayout.y +
          childLayout.height +
          EXCALIDRAW_BOUND_TEXT_PADDING * 2;
      }
    });

    const layout = { y, height: bottom - y };
    layouts.set(subGraphId, layout);
    return layout;
  };

  graph.subGraphs.forEach((subGraph) => computeLayout(subGraph.id));
  return layouts;
};

const computeVertexLabelFontSize = (
  vertexType: string,
  text: string,
  width: number,
  fontSize?: number
) => {
  const safeFontSize = fontSize || DEFAULT_FONT_SIZE;
  if (vertexType !== VERTEX_TYPE.CYLINDER || !text) {
    return safeFontSize;
  }

  const availableWidth = Math.max(20, width - VERTEX_LABEL_HORIZONTAL_PADDING);
  const estimatedWidth = estimateLabelWidth(text, safeFontSize);
  if (estimatedWidth <= availableWidth) {
    return safeFontSize;
  }

  const longestLineLength = Math.max(
    ...text.split("\n").map((line) => line.length)
  );
  return Math.max(
    MIN_VERTEX_LABEL_FONT_SIZE,
    Math.floor(
      availableWidth / (longestLineLength * SUBGRAPH_LABEL_WIDTH_RATIO)
    )
  );
};

/**
 * A swimlane's header (Pele lays nothing out in it): its title, reading
 * upwards in a column on the lane's side or in a row on its top, and the line
 * between it and the lane's content.
 */
const createLaneHeaderElements = (
  {
    width: headerWidth,
    height: headerHeight,
    vertical,
  }: NonNullable<Flowchart["subGraphs"][number]["laneHeader"]>,
  lane: {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    text: string;
    fontSize: number;
    containerStyle: ReturnType<typeof computeExcalidrawVertexStyle>;
    labelStyle: ReturnType<typeof computeExcalidrawVertexLabelStyle>;
  }
): ExcalidrawElementSkeleton[] => {
  const header = vertical
    ? { x: lane.x, y: lane.y, width: headerWidth, height: lane.height }
    : { x: lane.x, y: lane.y, width: lane.width, height: headerHeight };
  const strokeColor = lane.containerStyle.strokeColor ?? DEFAULT_TEXT_COLOR;
  const elements: ExcalidrawElementSkeleton[] = [
    transformToExcalidrawLineSkeleton({
      type: "line",
      startX: vertical ? header.x + header.width : header.x,
      startY: vertical ? header.y : header.y + header.height,
      endX: header.x + header.width,
      endY: header.y + header.height,
      strokeColor,
      strokeWidth: lane.containerStyle.strokeWidth ?? 2,
      strokeStyle: lane.containerStyle.strokeStyle,
    }),
  ];
  if (lane.text) {
    // a box reading along the column, turned around its center to it
    const [width, height] = vertical
      ? [header.height, header.width]
      : [header.width, header.height];
    elements.unshift({
      id: lane.id,
      type: "rectangle",
      x: header.x + (header.width - width) / 2,
      y: header.y + (header.height - height) / 2,
      width,
      height,
      ...(vertical ? { angle: LANE_TITLE_ANGLE } : {}),
      strokeColor: "transparent",
      backgroundColor: "transparent",
      label: {
        text: lane.text,
        fontSize: lane.fontSize,
        // in the lane's stroke color (the box, which it'd inherit, has none)
        strokeColor,
        ...lane.labelStyle,
        ...(vertical ? { angle: LANE_TITLE_ANGLE } : {}),
      },
    });
  }
  return elements;
};

export const FlowchartToExcalidrawSkeletonConverter = new GraphConverter({
  converter: (graph: Flowchart, options) => {
    // subgraphs, then edges, then (opaque) vertices above the edges
    const subGraphElements: ExcalidrawElementSkeleton[] = [];
    const edgeElements: ExcalidrawElementSkeleton[] = [];
    const vertexElements: ExcalidrawElementSkeleton[] = [];
    // subgraphs' titles, above the edges crossing them
    const titleElements: ExcalidrawElementSkeleton[] = [];
    const fontSize = options.fontSize;
    const safeFontSize = fontSize || DEFAULT_FONT_SIZE;
    const verticalExpansions = computeVerticalExpansions(graph, safeFontSize);
    const subGraphLayouts = computeSubGraphLayouts(
      graph,
      verticalExpansions,
      safeFontSize
    );
    const subGraphHorizontalLayouts = computeSubGraphHorizontalLayouts(
      graph,
      safeFontSize
    );
    const horizontalOffsets = computeHorizontalOffsets(
      graph,
      subGraphHorizontalLayouts
    );
    const subGraphIds = new Set(graph.subGraphs.map((subGraph) => subGraph.id));
    const resizedSubGraphIds = new Set(
      graph.subGraphs
        .filter((subGraph) => {
          const horizontalLayout = subGraphHorizontalLayouts.get(subGraph.id);
          const verticalLayout = subGraphLayouts.get(subGraph.id);
          const hasMultilineLabel = getText(subGraph).includes("\n");

          return (
            (hasMultilineLabel && horizontalLayout?.width !== subGraph.width) ||
            verticalLayout?.height !== subGraph.height
          );
        })
        .map((subGraph) => subGraph.id)
    );

    // SubGraphs
    graph.subGraphs
      .slice()
      .reverse()
      .forEach((subGraph) => {
        // Not grouped with what's in them: Excalidraw keeps a group's elements
        // together in z-order, which would put the arrows of other subgraphs
        // above their (opaque) vertices
        const groupIds: string[] = [];
        const subGraphText = getText(subGraph);
        const subGraphLabelFontSize = safeFontSize;
        const horizontalLayout = subGraphHorizontalLayouts.get(subGraph.id) || {
          x: subGraph.x,
          width: subGraph.width,
        };
        const width = horizontalLayout.width;
        const x =
          horizontalLayout.x + (horizontalOffsets.get(subGraph.id) || 0);
        const layout = subGraphLayouts.get(subGraph.id) || subGraph;

        const containerStyle = computeExcalidrawVertexStyle(
          subGraph.containerStyle
        );
        const labelStyle = computeExcalidrawVertexLabelStyle(
          subGraph.labelStyle
        );

        const containerElement: ExcalidrawElementSkeleton = {
          id: subGraph.id,
          type: "rectangle",
          groupIds,
          x,
          y: layout.y,
          width,
          height: layout.height,
          ...containerStyle,
        };
        subGraphElements.push(containerElement);

        if (subGraph.laneHeader) {
          titleElements.push(
            ...createLaneHeaderElements(subGraph.laneHeader, {
              id: `${subGraph.id}__title`,
              x,
              y: layout.y,
              width,
              height: layout.height,
              text: subGraphText,
              fontSize: subGraphLabelFontSize,
              containerStyle,
              labelStyle,
            })
          );
        }
        // The title, on a band above the edges crossing the subgraph
        else if (subGraphText) {
          titleElements.push(
            createTitleBandElement({
              id: `${subGraph.id}__title`,
              box: { x, y: layout.y, width },
              text: subGraphText,
              fontSize: subGraphLabelFontSize,
              containerStyle,
              labelStyle,
            })
          );
        }
      });

    // Vertices
    Object.values(graph.vertices).forEach((vertex) => {
      if (!vertex) {
        return;
      }
      const groupIds: string[] = [];
      const vertexText = getText(vertex);
      const transformedX = vertex.x + (horizontalOffsets.get(vertex.id) || 0);
      const transformedY =
        vertex.y + getVerticalOffset(verticalExpansions, vertex.y);
      const vertexLabelFontSize = computeVertexLabelFontSize(
        vertex.type,
        vertexText,
        vertex.width,
        fontSize
      );

      // Compute custom style
      const containerStyle = computeExcalidrawVertexStyle(
        vertex.containerStyle
      );
      const labelStyle = computeExcalidrawVertexLabelStyle(vertex.labelStyle);

      let containerElement: ExcalidrawElementSkeleton = {
        id: vertex.id,
        type: "rectangle",
        groupIds,
        x: transformedX,
        y: transformedY,
        width: vertex.width,
        height: vertex.height,
        strokeWidth: 2,
        // a double circle's label is in its inner circle
        ...(vertex.type !== VERTEX_TYPE.DOUBLECIRCLE && {
          label: {
            groupIds,
            text: vertexText,
            fontSize: vertexLabelFontSize,
            ...labelStyle,
          },
        }),
        link: vertex.link || null,
        backgroundColor: NODE_BACKGROUND_COLOR,
        fillStyle: "solid",
        ...containerStyle,
      };
      // drawn above the outer one, which is filled
      let innerCircle: ExcalidrawElementSkeleton | undefined;

      switch (vertex.type) {
        case VERTEX_TYPE.STADIUM: {
          containerElement = { ...containerElement, roundness: { type: 3 } };
          break;
        }
        case VERTEX_TYPE.ROUND: {
          containerElement = { ...containerElement, roundness: { type: 3 } };
          break;
        }
        case VERTEX_TYPE.DOUBLECIRCLE: {
          const CIRCLE_MARGIN = 5;
          // Create new groupId for double circle
          groupIds.push(`doublecircle_${vertex.id}}`);
          // Create inner circle element
          innerCircle = {
            type: "ellipse",
            groupIds,
            x: transformedX + CIRCLE_MARGIN,
            y: transformedY + CIRCLE_MARGIN,
            width: vertex.width - CIRCLE_MARGIN * 2,
            height: vertex.height - CIRCLE_MARGIN * 2,
            strokeWidth: 2,
            roundness: { type: 3 },
            label: {
              groupIds,
              text: vertexText,
              fontSize: vertexLabelFontSize,
              ...labelStyle,
            },
          };
          containerElement = { ...containerElement, groupIds, type: "ellipse" };
          break;
        }
        case VERTEX_TYPE.CIRCLE: {
          containerElement.type = "ellipse";
          break;
        }
        case VERTEX_TYPE.DIAMOND: {
          containerElement.type = "diamond";
          break;
        }
      }

      vertexElements.push(containerElement);
      if (innerCircle) {
        vertexElements.push(innerCircle);
      }
    });

    // Edges
    // Parallel edges join the same two nodes: each keeps its own arrow id
    const arrowIds = new Set<string>();
    graph.edges.forEach((edge) => {
      const groupIds: string[] = [];

      // Get arrow position data
      const { startX, startY, reflectionPoints } = edge;
      const startHorizontalOffset = horizontalOffsets.get(edge.start) || 0;
      const endHorizontalOffset = horizontalOffsets.get(edge.end) || 0;
      // (vertical offsets keep a route orthogonal: they're the same for
      // points at the same height)
      let orthogonal = !!edge.orthogonal;
      let transformedReflectionPoints = (
        orthogonal
          ? offsetOrthogonalRoute(
              reflectionPoints,
              startHorizontalOffset,
              endHorizontalOffset
            )
          : reflectionPoints.map((point, index) => {
              const progress =
                reflectionPoints.length > 1
                  ? index / (reflectionPoints.length - 1)
                  : 0;
              return {
                ...point,
                x:
                  point.x +
                  startHorizontalOffset +
                  (endHorizontalOffset - startHorizontalOffset) * progress,
              };
            })
      ).map((point) => ({
        ...point,
        y: point.y + getVerticalOffset(verticalExpansions, point.y),
      }));

      // Get supported arrow type
      const arrowType = computeExcalidrawArrowType(edge.type || "arrow_point");

      // Bind start and end vertex to arrow
      const startVertex = [...vertexElements, ...subGraphElements].find(
        (e) => e.id === edge.start
      );
      const endVertex = [...vertexElements, ...subGraphElements].find(
        (e) => e.id === edge.end
      );
      if (!startVertex || !endVertex) {
        return;
      }

      const startsAtSubGraph = subGraphIds.has(edge.start);
      for (const [endpoint, element, other] of [
        ["start", startVertex, endVertex],
        ["end", endVertex, startVertex],
      ] as const) {
        if (!resizedSubGraphIds.has(element.id ?? "")) {
          continue;
        }
        const attached =
          orthogonal &&
          attachOrthogonalRouteToElement(
            transformedReflectionPoints,
            element,
            endpoint
          );
        if (attached) {
          transformedReflectionPoints = attached;
          continue;
        }
        orthogonal = false;
        transformedReflectionPoints = attachRouteToElement(
          transformedReflectionPoints,
          element,
          endpoint,
          getElementCenter(other)
        );
      }
      // (as a safety net: Excalidraw rejects elbow arrows that aren't)
      orthogonal = orthogonal && isOrthogonalRoute(transformedReflectionPoints);

      // Calculate Excalidraw arrow's points
      const points = transformedReflectionPoints.map((point) =>
        localPoint(
          point.x - transformedReflectionPoints[0].x,
          point.y - transformedReflectionPoints[0].y
        )
      );
      const transformedStartY = startsAtSubGraph
        ? transformedReflectionPoints[0].y
        : startY + getVerticalOffset(verticalExpansions, startY);

      let arrowId = `${edge.start}_${edge.end}`;
      for (let i = 1; arrowIds.has(arrowId); i++) {
        arrowId = `${edge.start}_${edge.end}_${i}`;
      }
      arrowIds.add(arrowId);
      const containerElement: ValidLinearElement = {
        id: arrowId,
        type: "arrow",
        groupIds,
        x: startsAtSubGraph
          ? transformedReflectionPoints[0].x
          : startX + startHorizontalOffset,
        y: transformedStartY,
        // 4 and 2 are the Excalidraw's stroke width of thick and thin respectively
        // TODO: use constant exported from Excalidraw package
        strokeWidth: edge.stroke === "thick" ? 4 : 2,
        strokeStyle: edge.stroke === "dotted" ? "dashed" : undefined,
        points,
        ...(edge.text
          ? {
              label: {
                text: getText(edge),
                fontSize,
                groupIds,
                // Where along the arrow Excalidraw centers the label (where
                // supported)
                ...(edge.labelPosition !== undefined
                  ? { labelPosition: edge.labelPosition }
                  : {}),
              },
            }
          : {}),
        roundness: { type: 2 },
        ...(orthogonal ? getElbowArrowProps(points) : {}),
        ...arrowType,
        start: {
          id: startVertex.id || "",
        },
        end: {
          id: endVertex.id || "",
        },
      };

      edgeElements.push(containerElement);
    });

    return {
      elements: [
        ...subGraphElements,
        ...edgeElements,
        ...titleElements,
        ...vertexElements,
      ],
    };
  },
});
