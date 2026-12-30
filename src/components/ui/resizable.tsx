"use client";

import { GripVerticalIcon } from "lucide-react";
import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cn } from "@/lib/utils";

/*
 * Panels that trade space across handles, with react-resizable-panels' API
 * (`orientation`; `defaultSize`, `minSize`, `maxSize` and `collapsible` on
 * each panel, a number in pixels or a string such as "30%"; `panelRef`,
 * `groupRef`, `defaultLayout`, `onLayoutChanged`) over an engine written
 * here, so it needs no package of its own. Each panel's size is a
 * percentage of the panels' length along the group, which its flex grow
 * follows, and each handle is a focusable separator that a pointer or the
 * keys move.
 */

type Orientation = "horizontal" | "vertical";

/** Each panel's size in percent, by panel id. */
type Layout = Record<string, number>;

interface LayoutChangedMeta {
  /** Whether a pointer or a key on a handle made the change. */
  isUserInteraction: boolean;
}

interface PanelSize {
  asPercentage: number;
  inPixels: number;
}

interface PanelImperativeHandle {
  /** Collapses a collapsible panel to its `collapsedSize`. */
  collapse: () => void;
  /** Expands a collapsed panel to the size it had before. */
  expand: () => void;
  getSize: () => PanelSize;
  isCollapsed: () => boolean;
  /** Resizes the panel: a number is pixels, a string without a unit is percent. */
  resize: (size: number | string) => void;
}

interface GroupImperativeHandle {
  getLayout: () => Layout;
  setLayout: (layout: Layout) => Layout;
}

/** A size: a number is pixels; a string takes `%`, `px`, `rem`, `em`, `vh` or `vw`, and no unit is percent. */
type Size = number | string;

interface PanelConstraintProps {
  /**
   * The size it collapses to.
   *
   * @default 0
   */
  collapsedSize?: Size;
  /** How far below `minSize` a drag goes before the panel snaps shut, and back above `collapsedSize` before it opens. Half the way between them by default. */
  collapsedThreshold?: Size;
  /** Whether dragging past its minimum, Enter on its handle or `collapse()` closes it. */
  collapsible?: boolean;
  /** Where it starts. Panels without one share what is left. */
  defaultSize?: Size;
  /** Keeps its size, whatever the handles do. */
  disabled?: boolean;
  /**
   * The largest it gets.
   *
   * @default "100%"
   */
  maxSize?: Size;
  /**
   * The smallest it gets while open.
   *
   * @default 0
   */
  minSize?: Size;
}

const fix = (value: number) => Number.parseFloat(value.toFixed(3));

const near = (a: number, b: number, tolerance = 0) =>
  Math.abs(fix(a) - fix(b)) <= tolerance;

const compare = (a: number, b: number) => {
  if (near(a, b)) {
    return 0;
  }
  return a > b ? 1 : -1;
};

const toPixels = (value: Size, axisSize: number, element: HTMLElement) => {
  if (typeof value === "number") {
    return value;
  }
  const amount = Number.parseFloat(value);
  const fontSize = (node: Element) =>
    Number.parseFloat(getComputedStyle(node).fontSize);
  const view = element.ownerDocument.defaultView ?? window;
  if (value.endsWith("px")) {
    return amount;
  }
  if (value.endsWith("rem")) {
    return amount * fontSize(element.ownerDocument.documentElement);
  }
  if (value.endsWith("em")) {
    return amount * fontSize(element);
  }
  if (value.endsWith("vh")) {
    return (amount / 100) * view.innerHeight;
  }
  if (value.endsWith("vw")) {
    return (amount / 100) * view.innerWidth;
  }
  return (amount / 100) * axisSize;
};

/** A panel's limits, in percent of the group. */
interface Constraints {
  collapsedSize: number;
  collapsedThreshold?: number;
  collapsible: boolean;
  defaultSize?: number;
  disabled?: boolean;
  maxSize: number;
  minSize: number;
}

/** A size kept within a panel's limits; a collapsible panel snaps shut past its threshold. */
const sizeWithin = (
  limits: Constraints,
  previous: number,
  size: number,
  overrideDisabled = false
) => {
  if (limits.disabled && !overrideDisabled) {
    return previous;
  }
  let next = size;
  if (compare(next, limits.minSize) < 0) {
    if (limits.collapsible) {
      const threshold =
        limits.collapsedThreshold ??
        (limits.minSize - limits.collapsedSize) / 2;
      const wasCollapsed = compare(previous, limits.collapsedSize) <= 0;
      const edge = wasCollapsed
        ? limits.collapsedSize + threshold
        : limits.minSize - threshold;
      const side = compare(next, edge);
      const shut =
        compare(next, limits.collapsedSize) <= 0 ||
        side < 0 ||
        (limits.collapsedThreshold !== undefined && wasCollapsed && side === 0);
      next = shut ? limits.collapsedSize : limits.minSize;
    } else {
      next = limits.minSize;
    }
  }
  return fix(Math.min(limits.maxSize, next));
};

interface Adjustment {
  delta: number;
  initial: number[];
  limits: Constraints[];
  pivots: [number, number];
  previous: number[];
  trigger?: "imperative" | "keyboard";
}

const withSign = (delta: number, amount: number) =>
  delta < 0 ? -amount : amount;

/**
 * A key opens a collapsed panel straight to its minimum, and closes one at
 * its minimum straight to collapsed.
 */
const keyboardDelta = ({ delta, initial, limits, pivots }: Adjustment) => {
  const [first, second] = pivots;
  let next = delta;
  const opening = next < 0 ? second : first;
  const openingSize = initial[opening];
  const open = limits[opening];
  if (
    open.collapsible &&
    near(openingSize, open.collapsedSize) &&
    compare(open.minSize - openingSize, Math.abs(next)) > 0
  ) {
    next = withSign(next, open.minSize - openingSize);
  }
  const closing = next < 0 ? first : second;
  const closingSize = initial[closing];
  const shut = limits[closing];
  if (
    shut.collapsible &&
    near(closingSize, shut.minSize) &&
    compare(closingSize - shut.collapsedSize, Math.abs(next)) > 0
  ) {
    next = withSign(next, closingSize - shut.collapsedSize);
  }
  return next;
};

/** A collapsed panel opens once a drag passes its threshold, and not before. */
const dragDelta = ({ delta, initial, limits, pivots }: Adjustment) => {
  const index = delta < 0 ? pivots[1] : pivots[0];
  const panel = limits[index];
  const size = initial[index];
  if (
    !panel.collapsible ||
    compare(size, panel.minSize) >= 0 ||
    compare(size + Math.abs(delta), panel.minSize) >= 0
  ) {
    return delta;
  }
  const range = panel.minSize - panel.collapsedSize;
  const side = compare(Math.abs(delta), panel.collapsedThreshold ?? range / 2);
  const open =
    side > 0 ||
    (side === 0 && panel.collapsedThreshold === undefined && delta < 0);
  return open ? withSign(delta, range) : 0;
};

/** The delta, cut to the most the growing side can take. */
const growRoom = (adjustment: Adjustment, delta: number) => {
  const { initial, limits, pivots, trigger } = adjustment;
  const step = delta < 0 ? 1 : -1;
  let available = 0;
  for (
    let index = delta < 0 ? pivots[1] : pivots[0];
    index >= 0 && index < limits.length;
    index += step
  ) {
    const size = initial[index];
    available +=
      sizeWithin(limits[index], size, 100, trigger === "imperative") - size;
  }
  return withSign(delta, Math.min(Math.abs(delta), Math.abs(available)));
};

/** The shrinking side gives way, the nearest panel first; returns how much it gave. */
const shrinkSide = (adjustment: Adjustment, delta: number, next: number[]) => {
  const { initial, limits, pivots, trigger } = adjustment;
  const wanted = Math.abs(delta).toFixed(3);
  let applied = 0;
  for (
    let index = delta < 0 ? pivots[0] : pivots[1];
    index >= 0 && index < limits.length;
    index += delta < 0 ? -1 : 1
  ) {
    const size = initial[index];
    const remaining = Math.abs(delta) - Math.abs(applied);
    const safe = sizeWithin(
      limits[index],
      size,
      size - remaining,
      trigger === "imperative"
    );
    if (!near(size, safe)) {
      applied += size - safe;
      next[index] = safe;
      const done =
        applied
          .toFixed(3)
          .localeCompare(wanted, undefined, { numeric: true }) >= 0;
      if (done) {
        break;
      }
    }
  }
  return applied;
};

/** The growing pivot takes what the other side gave, and passes on what it can't. */
const growPivot = (
  adjustment: Adjustment,
  delta: number,
  applied: number,
  next: number[]
) => {
  const { initial, limits, pivots, trigger } = adjustment;
  const imperative = trigger === "imperative";
  const pivot = delta < 0 ? pivots[1] : pivots[0];
  const unsafe = initial[pivot] + applied;
  const safe = sizeWithin(limits[pivot], initial[pivot], unsafe, imperative);
  next[pivot] = safe;
  let remaining = unsafe - safe;
  for (
    let index = pivot;
    !near(remaining, 0) && index >= 0 && index < limits.length;
    index += delta > 0 ? -1 : 1
  ) {
    const current = next[index];
    const fitted = sizeWithin(
      limits[index],
      current,
      current + remaining,
      imperative
    );
    if (!near(current, fitted)) {
      remaining -= fitted - current;
      next[index] = fitted;
    }
  }
};

/**
 * A layout with `delta` percent moved across the handle between the two
 * panels at `pivots`: the first grows by it (or shrinks, when negative), and
 * the panels on the other side give way in turn, within their limits.
 */
const adjustLayout = (adjustment: Adjustment) => {
  const { initial, previous, trigger } = adjustment;
  if (near(adjustment.delta, 0)) {
    return initial;
  }
  const delta = growRoom(
    adjustment,
    trigger === "keyboard" ? keyboardDelta(adjustment) : dragDelta(adjustment)
  );
  const next = [...initial];
  const applied = shrinkSide(adjustment, delta, next);
  if (previous.every((size, index) => size === next[index])) {
    return previous;
  }
  growPivot(adjustment, delta, applied, next);
  const total = next.reduce((sum, size) => sum + size, 0);
  return near(total, 100, 0.1) ? next : previous;
};

/** A layout scaled to 100% and kept within every panel's limits. */
const validateLayout = (sizes: number[], limits: Constraints[]) => {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const next =
    near(total, 100) || !sizes.length
      ? [...sizes]
      : sizes.map((size) => (100 / total) * size);
  let remaining = 0;
  next.forEach((size, index) => {
    const safe = sizeWithin(limits[index], sizes[index], size, true);
    if (size !== safe) {
      remaining += size - safe;
      next[index] = safe;
    }
  });
  if (!near(remaining, 0)) {
    for (let index = 0; index < next.length; index += 1) {
      const size = next[index];
      const safe = sizeWithin(limits[index], size, size + remaining, true);
      if (size !== safe) {
        remaining -= safe - size;
        next[index] = safe;
        if (near(remaining, 0)) {
          break;
        }
      }
    }
  }
  return next;
};

/** The starting sizes: each `defaultSize`, and the rest shared equally. */
const defaultSizes = (limits: Constraints[]) => {
  const given = limits.filter((panel) => panel.defaultSize !== undefined);
  const taken = given.reduce((sum, panel) => sum + (panel.defaultSize ?? 0), 0);
  const share =
    limits.length > given.length
      ? fix((100 - taken) / (limits.length - given.length))
      : 0;
  return limits.map((panel) => panel.defaultSize ?? share);
};

interface PanelEntry {
  element: HTMLDivElement;
  id: string;
  idProp: string | number | undefined;
  onResize?: ResizablePanelProps["onResize"];
  props: PanelConstraintProps;
}

interface SeparatorEntry {
  disabled: boolean;
  element: HTMLDivElement;
}

interface GroupSettings {
  defaultLayout?: Layout;
  dir?: string;
  disableCursor: boolean;
  disabled: boolean;
  onLayoutChange?: (layout: Layout) => void;
  onLayoutChanged?: (layout: Layout, meta: LayoutChangedMeta) => void;
  orientation: Orientation;
}

const sameLayout = (a: Layout, b: Layout) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every(
    (id) => b[id] !== undefined && compare(a[id], b[id]) === 0
  );

/** A group's panels, handles and layout, which the parts read and change. */
const createGroupStore = () => {
  const panels = new Map<string, { current: PanelEntry }>();
  const separators = new Map<string, { current: SeparatorEntry }>();
  const listeners = new Set<() => void>();
  let element: HTMLDivElement | null = null;
  let settings: GroupSettings = {
    disableCursor: false,
    disabled: false,
    orientation: "horizontal",
  };
  /** The panels in the order they sit on screen, which is reversed right to left. */
  let order: PanelEntry[] = [];
  let limits: Constraints[] = [];
  let pivotsOf = new Map<string, [number, number]>();
  let axisSize = 0;
  let layout: Layout | undefined;
  let reported: Layout | undefined;
  /** Whether the layout was made while the group had no size, so its defaults wait. */
  let deferred = false;
  const expanded: Record<string, number> = {};
  let dirty = true;
  let scheduled = false;

  const sizes = () => order.map((panel) => layout?.[panel.id] ?? 0);

  const emit = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const report = (meta: LayoutChangedMeta) => {
    if (layout && !(reported && sameLayout(reported, layout))) {
      reported = { ...layout };
      settings.onLayoutChanged?.({ ...layout }, meta);
    }
  };

  const apply = (next: number[], meta?: LayoutChangedMeta) => {
    const previous = layout;
    const nextLayout: Layout = {};
    order.forEach((panel, index) => {
      nextLayout[panel.id] = next[index];
    });
    if (!(previous && sameLayout(previous, nextLayout))) {
      order.forEach((panel, index) => {
        const before = previous?.[panel.id];
        const panelLimits = limits[index];
        if (
          panelLimits.collapsible &&
          before !== undefined &&
          !near(before, panelLimits.collapsedSize) &&
          near(nextLayout[panel.id], panelLimits.collapsedSize)
        ) {
          expanded[panel.id] = before;
        }
      });
      layout = nextLayout;
      emit();
      settings.onLayoutChange?.({ ...nextLayout });
      for (const panel of order) {
        const before = previous?.[panel.id];
        const now = nextLayout[panel.id];
        if (before === undefined || !near(before, now)) {
          panel.onResize?.(
            { asPercentage: now, inPixels: (now / 100) * axisSize },
            panel.idProp,
            before === undefined
              ? undefined
              : { asPercentage: before, inPixels: (before / 100) * axisSize }
          );
        }
      }
    }
    if (meta) {
      report(meta);
    }
  };

  const sync = () => {
    dirty = false;
    if (!element) {
      return;
    }
    const vertical = settings.orientation === "vertical";
    const children = Array.from(element.children);
    const panelOf = new Map(
      [...panels.values()].map((ref) => [ref.current.element, ref.current])
    );
    const rtl = !vertical && getComputedStyle(element).direction === "rtl";
    const inDom = children.flatMap((child) => {
      const panel = panelOf.get(child as HTMLDivElement);
      return panel ? [panel] : [];
    });
    order = rtl ? inDom.reverse() : inDom;
    axisSize = order.reduce(
      (sum, panel) =>
        sum +
        (vertical ? panel.element.offsetHeight : panel.element.offsetWidth),
      0
    );
    const percent = (value: Size | undefined, panel: PanelEntry) =>
      value === undefined
        ? undefined
        : fix((toPixels(value, axisSize, panel.element) / axisSize) * 100);
    limits = order.map((panel) => {
      const { props } = panel;
      if (!axisSize) {
        return {
          collapsedSize: 0,
          collapsible: props.collapsible === true,
          disabled: props.disabled,
          maxSize: 100,
          minSize: 0,
        };
      }
      return {
        collapsedSize: percent(props.collapsedSize, panel) ?? 0,
        collapsedThreshold: percent(props.collapsedThreshold, panel),
        collapsible: props.collapsible === true,
        defaultSize: percent(props.defaultSize, panel),
        disabled: props.disabled,
        maxSize: percent(props.maxSize, panel) ?? 100,
        minSize: percent(props.minSize, panel) ?? 0,
      };
    });

    // Each handle sits between the panels before and after it.
    pivotsOf = new Map();
    const separatorOf = new Map(
      [...separators.entries()].map(([id, ref]) => [ref.current.element, id])
    );
    children.forEach((child, index) => {
      const id = separatorOf.get(child as HTMLDivElement);
      if (id === undefined) {
        return;
      }
      const before = children
        .slice(0, index)
        .reverse()
        .find((node) => panelOf.has(node as HTMLDivElement));
      const after = children
        .slice(index + 1)
        .find((node) => panelOf.has(node as HTMLDivElement));
      if (!(before && after)) {
        return;
      }
      const a = order.indexOf(
        panelOf.get(before as HTMLDivElement) as PanelEntry
      );
      const b = order.indexOf(
        panelOf.get(after as HTMLDivElement) as PanelEntry
      );
      pivotsOf.set(id, [Math.min(a, b), Math.max(a, b)]);
    });

    const ids = order.map((panel) => panel.id);
    const covers = (candidate: Layout | undefined): candidate is Layout =>
      !!candidate &&
      Object.keys(candidate).length === ids.length &&
      ids.every((id) => candidate[id] !== undefined);
    let next: number[];
    if (covers(layout) && !(deferred && axisSize)) {
      next = ids.map((id) => layout?.[id] ?? 0);
    } else if (covers(settings.defaultLayout)) {
      const { defaultLayout } = settings;
      next = ids.map((id) => defaultLayout[id]);
    } else {
      next = defaultSizes(limits);
    }
    deferred = !axisSize;
    apply(validateLayout(next, limits), { isUserInteraction: false });
  };

  const invalidate = () => {
    dirty = true;
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (dirty) {
          sync();
        }
      });
    }
  };

  /** Moves the handle `id` by `delta` percent, as a key or a pointer does. */
  const move = (
    id: string,
    delta: number,
    initial: number[],
    trigger?: "keyboard"
  ) => {
    const pivots = pivotsOf.get(id);
    if (!pivots) {
      return false;
    }
    const current = sizes();
    const next = validateLayout(
      adjustLayout({
        delta,
        initial,
        limits,
        pivots,
        previous: current,
        trigger,
      }),
      limits
    );
    if (next.every((size, index) => near(size, current[index]))) {
      return false;
    }
    apply(next);
    return true;
  };

  /** Resizes a panel from code, against its neighbor. */
  const resizePanel = (id: string, size: number) => {
    const index = order.findIndex((panel) => panel.id === id);
    if (index === -1 || order.length < 2) {
      return;
    }
    const current = sizes();
    const last = index === order.length - 1;
    const next = validateLayout(
      adjustLayout({
        delta: last ? current[index] - size : size - current[index],
        initial: current,
        limits,
        pivots: last ? [index - 1, index] : [index, index + 1],
        previous: current,
        trigger: "imperative",
      }),
      limits
    );
    apply(next, { isUserInteraction: false });
  };

  const panelState = (id: string) => {
    const index = order.findIndex((panel) => panel.id === id);
    return { index, limits: limits[index], size: layout?.[id] ?? 0 };
  };

  return {
    /** The aria values of the handle `id`: the size of the panel before it, and how far it can go. */
    ariaOf: (id: string) => {
      const pivots = pivotsOf.get(id);
      if (!(pivots && layout)) {
        return "";
      }
      const current = sizes();
      const [first] = pivots;
      const panel = limits[first];
      const now = current[first];
      const reach = (to: number) =>
        validateLayout(
          adjustLayout({
            delta: to - now,
            initial: current,
            limits,
            pivots,
            previous: current,
          }),
          limits
        )[first];
      const min = reach(
        panel.collapsible ? panel.collapsedSize : panel.minSize
      );
      return JSON.stringify([now, min, reach(panel.maxSize), order[first].id]);
    },
    attach: (node: HTMLDivElement | null) => {
      element = node;
    },
    collapse: (id: string) => {
      const { limits: panel, size } = panelState(id);
      if (panel?.collapsible && !near(size, panel.collapsedSize)) {
        expanded[id] = size;
        resizePanel(id, panel.collapsedSize);
      }
    },
    configure: (next: GroupSettings) => {
      if (
        next.orientation !== settings.orientation ||
        next.dir !== settings.dir
      ) {
        dirty = true;
      }
      settings = next;
    },
    cursorDisabled: () => settings.disableCursor,
    dirty: () => dirty,
    disabled: () => settings.disabled,
    element: () => element,
    expand: (id: string) => {
      const { limits: panel, size } = panelState(id);
      if (panel?.collapsible && near(size, panel.collapsedSize)) {
        const before = expanded[id];
        resizePanel(
          id,
          before !== undefined && before >= panel.minSize
            ? before
            : panel.minSize
        );
      }
    },
    /** The flex grow of panel `id`: its size, once laid out. */
    growOf: (id: string) => layout?.[id] ?? settings.defaultLayout?.[id],
    invalidate,
    isCollapsed: (id: string) => {
      const { limits: panel, size } = panelState(id);
      return !!panel?.collapsible && near(size, panel.collapsedSize);
    },
    layout: () => ({ ...layout }),
    move,
    order: () => order,
    orientation: () => settings.orientation,
    panelSize: (id: string): PanelSize => {
      const size = layout?.[id] ?? 0;
      return { asPercentage: size, inPixels: (size / 100) * axisSize };
    },
    /** The two panels on either side of the handle `id`. */
    panelsBeside: (id: string) => {
      const pivots = pivotsOf.get(id);
      return pivots ? [order[pivots[0]], order[pivots[1]]] : [];
    },
    registerPanel: (id: string, ref: { current: PanelEntry }) => {
      panels.set(id, ref);
      invalidate();
      return () => {
        if (panels.get(id) === ref) {
          panels.delete(id);
          invalidate();
        }
      };
    },
    registerSeparator: (id: string, ref: { current: SeparatorEntry }) => {
      separators.set(id, ref);
      invalidate();
      return () => {
        if (separators.get(id) === ref) {
          separators.delete(id);
          invalidate();
        }
      };
    },
    report,
    resize: (id: string, size: Size) => {
      const panel = order.find((entry) => entry.id === id);
      if (panel && axisSize) {
        resizePanel(
          id,
          fix((toPixels(size, axisSize, panel.element) / axisSize) * 100)
        );
      }
    },
    /** The group's handles that move, in the order they sit in. */
    separators: () => {
      const children: Element[] = Array.from(element?.children ?? []);
      return [...separators.entries()]
        .filter(([, ref]) => !ref.current.disabled)
        .map(([id, ref]) => ({ element: ref.current.element, id }))
        .sort(
          (a, b) => children.indexOf(a.element) - children.indexOf(b.element)
        );
    },
    setLayout: (next: Layout) => {
      const current = sizes();
      apply(
        validateLayout(
          order.map((panel, index) => next[panel.id] ?? current[index]),
          limits
        ),
        { isUserInteraction: false }
      );
      return { ...layout };
    },
    sizes,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync,
    /** Enter on a handle: collapses the panel before it, or opens it again. */
    toggle: (id: string) => {
      const pivots = pivotsOf.get(id);
      if (!pivots) {
        return;
      }
      const [first] = pivots;
      const panel = limits[first];
      const current = sizes();
      if (panel.collapsible) {
        const now = current[first];
        const to = near(now, panel.collapsedSize)
          ? (expanded[order[first].id] ?? panel.minSize)
          : panel.collapsedSize;
        if (move(id, to - now, current, "keyboard")) {
          report({ isUserInteraction: true });
        }
      }
    },
  };
};

type GroupStore = ReturnType<typeof createGroupStore>;

const GroupContext = createContext<GroupStore | null>(null);

const useGroup = (part: string) => {
  const group = useContext(GroupContext);
  if (!group) {
    throw new Error(`${part} must be used within a <Resizable />`);
  }
  return group;
};

const assignRef = <T,>(ref: React.Ref<T> | undefined, value: T) => {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref) {
    ref.current = value;
  }
};

/** A ref for a panel's `panelRef`. */
export const usePanelRef = () => useRef<PanelImperativeHandle | null>(null);

/** A ref for a group's `groupRef`. */
export const useGroupRef = () => useRef<GroupImperativeHandle | null>(null);

const noSubscribe = () => () => undefined;

/** Whether the pointer is a finger, which gets a wider handle to hit. */
const useCoarsePointer = () =>
  useSyncExternalStore(
    noSubscribe,
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false
  );

export type ResizableProps = React.HTMLAttributes<HTMLDivElement> & {
  /** The panels and the handles between them. */
  children?: React.ReactNode;
  className?: string;
  /** Each panel's starting size in percent, by panel id, as `onLayoutChanged` gives it. */
  defaultLayout?: Layout;
  /** Leaves the global cursor alone while a handle is pointed at or dragged. */
  disableCursor?: boolean;
  /** Keeps every handle still. */
  disabled?: boolean;
  /** The group's element. */
  elementRef?: React.Ref<HTMLDivElement | null>;
  /** Reads and sets the layout by panel id. */
  groupRef?: React.Ref<GroupImperativeHandle | null>;
  id?: string | number;
  /** Runs on every change of the layout, every frame of a drag included. */
  onLayoutChange?: (layout: Layout) => void;
  /** Runs once a change ends: the pointer lifts, a key is pressed, or the group lays out. */
  onLayoutChanged?: (layout: Layout, meta: LayoutChangedMeta) => void;
  /**
   * Whether the panels sit side by side (`horizontal`) or stack (`vertical`).
   *
   * @default "horizontal"
   */
  orientation?: Orientation;
  /**
   * The least width (or height) a handle answers the pointer across, in
   * pixels, for a mouse and for a finger.
   * @default { coarse: 20, fine: 10 }
   */
  resizeTargetMinimumSize?: { coarse: number; fine: number };
  /** Styles for the group. Its `display`, `flex-direction`, `flex-wrap` and `touch-action` stay its own. */
  style?: React.CSSProperties;
};

const HIT_TARGET = { coarse: 20, fine: 10 };

const HitTargetContext = createContext(HIT_TARGET);

export const Resizable = (props: ResizableProps) => {
  const {
    children,
    className,
    defaultLayout,
    disableCursor = false,
    disabled = false,
    elementRef,
    groupRef,
    id: idProp,
    onLayoutChange,
    onLayoutChanged,
    orientation = "horizontal",
    resizeTargetMinimumSize,
    style,
    ...rest
  } = props;
  const [group] = useState(createGroupStore);
  const generatedId = useId();
  const element = useRef<HTMLDivElement | null>(null);

  group.configure({
    defaultLayout,
    dir: rest.dir,
    disableCursor,
    disabled,
    onLayoutChange,
    onLayoutChanged,
    orientation,
  });

  useImperativeHandle(
    groupRef,
    () => ({ getLayout: group.layout, setLayout: group.setLayout }),
    [group]
  );

  useLayoutEffect(() => {
    group.attach(element.current);
    group.sync();
    const node = element.current;
    if (!node) {
      return;
    }
    const observer = new ResizeObserver(() => group.invalidate());
    observer.observe(node);
    return () => {
      observer.disconnect();
      group.attach(null);
    };
  }, [group]);

  // The parts register in their own effects, which run before this one.
  useLayoutEffect(() => {
    if (group.dirty()) {
      group.sync();
    }
  });

  const setElement = useCallback(
    (node: HTMLDivElement | null) => {
      element.current = node;
      assignRef(elementRef, node);
    },
    [elementRef]
  );

  return (
    <GroupContext.Provider value={group}>
      <HitTargetContext.Provider value={resizeTargetMinimumSize ?? HIT_TARGET}>
        <div
          data-slot="resizable"
          {...rest}
          className={cn(
            "flex h-full w-full",
            className
          )}
          data-group
          id={idProp === undefined ? generatedId : String(idProp)}
          ref={setElement}
          style={{
            height: "100%",
            overflow: "hidden",
            width: "100%",
            ...style,
            display: "flex",
            flexDirection: orientation === "horizontal" ? "row" : "column",
            flexWrap: "nowrap",
            // Panels scroll across the group's axis; the handles take the drag along it.
            touchAction: orientation === "horizontal" ? "pan-y" : "pan-x",
          }}
        >
          {children}
        </div>
      </HitTargetContext.Provider>
    </GroupContext.Provider>
  );
};

export type ResizablePanelProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onResize"
> &
  PanelConstraintProps & {
    className?: string;
    /** The panel's element. */
    elementRef?: React.Ref<HTMLDivElement | null>;
    id?: string | number;
    /** Runs when its size changes, with the size before. */
    onResize?: (
      panelSize: PanelSize,
      id: string | number | undefined,
      prevPanelSize: PanelSize | undefined
    ) => void;
    /** Collapses, expands, reads and resizes the panel. */
    panelRef?: React.Ref<PanelImperativeHandle | null>;
    /** Styles for the panel's content box, which scrolls. Its `touch-action` stays its own. */
    style?: React.CSSProperties;
  };

const PANEL_BOX: React.CSSProperties = {
  border: "none",
  borderWidth: 0,
  height: "auto",
  margin: 0,
  maxHeight: "100%",
  maxWidth: "100%",
  minHeight: 0,
  minWidth: 0,
  padding: 0,
  width: "auto",
};

export const ResizablePanel = (props: ResizablePanelProps) => {
  const {
    children,
    className,
    collapsedSize,
    collapsedThreshold,
    collapsible,
    defaultSize,
    disabled,
    elementRef,
    id: idProp,
    maxSize,
    minSize,
    onResize,
    panelRef,
    style,
    ...rest
  } = props;
  const group = useGroup("ResizablePanel");
  const generatedId = useId();
  const id = idProp === undefined ? generatedId : String(idProp);
  const element = useRef<HTMLDivElement | null>(null);
  const entry = useRef<PanelEntry | null>(null);
  const limitsKey = JSON.stringify([
    collapsedSize,
    collapsedThreshold,
    collapsible,
    defaultSize,
    disabled,
    maxSize,
    minSize,
  ]);

  useLayoutEffect(() => {
    entry.current = {
      element: element.current as HTMLDivElement,
      id,
      idProp,
      onResize,
      props: {
        collapsedSize,
        collapsedThreshold,
        collapsible,
        defaultSize,
        disabled,
        maxSize,
        minSize,
      },
    };
  });

  useLayoutEffect(() => {
    if (!entry.current) {
      return;
    }
    return group.registerPanel(id, entry as { current: PanelEntry });
  }, [group, id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new limits lay the group out again.
  useLayoutEffect(() => {
    group.invalidate();
  }, [group, limitsKey]);

  useImperativeHandle(
    panelRef,
    () => ({
      collapse: () => group.collapse(id),
      expand: () => group.expand(id),
      getSize: () => group.panelSize(id),
      isCollapsed: () => group.isCollapsed(id),
      resize: (size) => group.resize(id, size),
    }),
    [group, id]
  );

  const grow = useSyncExternalStore(
    group.subscribe,
    () => group.growOf(id),
    () => group.growOf(id)
  );
  let flex: React.CSSProperties = { flexGrow: 1 };
  if (grow !== undefined) {
    flex = { flexGrow: grow };
  } else if (defaultSize !== undefined) {
    flex = {
      flexBasis: defaultSize,
      flexGrow: undefined,
      flexShrink: undefined,
    };
  }

  const setElement = useCallback(
    (node: HTMLDivElement | null) => {
      element.current = node;
      assignRef(elementRef, node);
    },
    [elementRef]
  );

  return (
    <div
      data-slot="resizable-panel"
      {...rest}
      data-disabled={disabled || undefined}
      data-panel
      id={id}
      ref={setElement}
      style={{
        ...PANEL_BOX,
        display: "flex",
        flexBasis: 0,
        flexShrink: 1,
        overflow: "visible",
        ...flex,
      }}
    >
      <div
        className={className}
        style={{
          flexGrow: 1,
          maxHeight: "100%",
          maxWidth: "100%",
          overflow: "auto",
          ...style,
          touchAction: group.orientation() === "horizontal" ? "pan-y" : "pan-x",
        }}
      >
        {children}
      </div>
    </div>
  );
};

interface ResizableResizeTriggerProps
  extends Omit<
    React.HTMLAttributes<HTMLDivElement>,
    "id" | "role" | "tabIndex"
  > {
  className?: string;
  /** Leaves the panels as they are on a double click, which otherwise restores a panel's `defaultSize`. */
  disableDoubleClick?: boolean;
  /** Keeps this handle still. */
  disabled?: boolean;
  /** The handle's element. */
  elementRef?: React.Ref<HTMLDivElement>;
  id?: string | number;
  /** Styles for the handle. Its `flex-grow`, `flex-shrink` and `touch-action` stay its own. */
  style?: React.CSSProperties;
  /**
   * Whether to show the handle
   *
   * @default false
   */
  withHandle?: boolean;
}

/** How far each key moves a handle, in percent, by the group's orientation. */
const KEY_STEPS: Record<string, Partial<Record<Orientation, number>>> = {
  ArrowDown: { vertical: 5 },
  ArrowLeft: { horizontal: -5 },
  ArrowRight: { horizontal: 5 },
  ArrowUp: { vertical: -5 },
  End: { horizontal: 100, vertical: 100 },
  Home: { horizontal: -100, vertical: -100 },
};

const separatorState = (flags: {
  disabled: boolean;
  dragging: boolean;
  focused: boolean;
  hovered: boolean;
}) => {
  if (flags.disabled) {
    return "disabled";
  }
  if (flags.dragging) {
    return "active";
  }
  if (flags.focused) {
    return "focus";
  }
  return flags.hovered ? "hover" : "inactive";
};

/** A pointer drag on the handle `id`, which moves it by the pointer's distance from where it was pressed. */
const useHandleDrag = (group: GroupStore, id: string, disabled: boolean) => {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    initial: number[];
    /** The panels' length along the group when the drag started. */
    length: number;
    pointer: number;
    unlock: () => void;
    x: number;
    y: number;
  } | null>(null);
  const horizontal = group.orientation() === "horizontal";

  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      disabled ||
      drag.current ||
      (event.pointerType === "mouse" && event.button !== 0)
    ) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    let unlock = () => undefined;
    if (!group.cursorDisabled()) {
      // The cursor stays a resize cursor wherever the drag takes it.
      const doc = event.currentTarget.ownerDocument;
      const sheet = doc.createElement("style");
      sheet.textContent = `*, *:hover { cursor: ${horizontal ? "ew-resize" : "ns-resize"} !important; }`;
      doc.head.append(sheet);
      unlock = () => {
        sheet.remove();
      };
    }
    drag.current = {
      initial: group.sizes(),
      length: group
        .order()
        .reduce(
          (sum, panel) =>
            sum +
            (horizontal
              ? panel.element.offsetWidth
              : panel.element.offsetHeight),
          0
        ),
      pointer: event.pointerId,
      unlock,
      x: event.clientX,
      y: event.clientY,
    };
    setDragging(true);
  };

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const { current } = drag;
    if (!current || current.pointer !== event.pointerId) {
      return;
    }
    const moved = horizontal
      ? event.clientX - current.x
      : event.clientY - current.y;
    if (current.length) {
      group.move(id, (moved / current.length) * 100, current.initial);
    }
  };

  const end = (event: React.PointerEvent<HTMLDivElement>) => {
    const { current } = drag;
    if (!current || current.pointer !== event.pointerId) {
      return;
    }
    drag.current = null;
    current.unlock();
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    group.report({ isUserInteraction: true });
  };

  return { dragging, end, move, start };
};

/**
 * The handle between two panels: drag it, or focus it and use the arrow keys, Home, End or Enter.
 *
 * @attr {"inactive" | "hover" | "focus" | "active" | "disabled"} data-separator Its state: `active` while it's dragged.
 */
export const ResizableResizeTrigger = (props: ResizableResizeTriggerProps) => {
  const {
    withHandle = false,
    className,
    children: _children,
    disabled: disabledProp = false,
    disableDoubleClick = false,
    elementRef,
    id: idProp,
    onBlur,
    onDoubleClick,
    onFocus,
    onKeyDown,
    onMouseDown,
    onPointerCancel,
    onPointerDown,
    onPointerEnter,
    onPointerLeave,
    onPointerMove,
    onPointerUp,
    style,
    ...rest
  } = props;
  const group = useGroup("ResizableResizeTrigger");
  const hitTarget = useContext(HitTargetContext);
  const coarse = useCoarsePointer();
  const generatedId = useId();
  const id = idProp === undefined ? generatedId : String(idProp);
  const element = useRef<HTMLDivElement | null>(null);
  const entry = useRef<SeparatorEntry | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const disabled = disabledProp || group.disabled();
  const drag = useHandleDrag(group, id, disabled);
  const orientation = group.orientation();
  const horizontal = orientation === "horizontal";
  const showCursor = !(disabled || group.cursorDisabled());
  const cursor = horizontal ? "ew-resize" : "ns-resize";
  const hitSize = coarse ? hitTarget.coarse : hitTarget.fine;

  useLayoutEffect(() => {
    entry.current = {
      disabled: disabledProp,
      element: element.current as HTMLDivElement,
    };
  });

  useLayoutEffect(() => {
    if (!entry.current) {
      return;
    }
    return group.registerSeparator(id, entry as { current: SeparatorEntry });
  }, [group, id]);

  const aria = useSyncExternalStore(
    group.subscribe,
    () => group.ariaOf(id),
    () => ""
  );
  const [now, min, max, controls]: (number | string | undefined)[] = aria
    ? JSON.parse(aria)
    : [];

  const setElement = useCallback(
    (node: HTMLDivElement | null) => {
      element.current = node;
      assignRef(elementRef, node);
    },
    [elementRef]
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabled) {
      return;
    }
    const steps = KEY_STEPS[event.key];
    if (steps) {
      event.preventDefault();
      const delta = steps[orientation];
      if (
        delta !== undefined &&
        group.move(id, delta, group.sizes(), "keyboard")
      ) {
        group.report({ isUserInteraction: true });
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      group.toggle(id);
    } else if (event.key === "F6") {
      // F6 goes to the group's next handle, Shift+F6 to the one before.
      event.preventDefault();
      const handles = group.separators();
      const at = handles.findIndex((handle) => handle.id === id);
      const to =
        (at + (event.shiftKey ? -1 : 1) + handles.length) % handles.length;
      handles[to]?.element.focus({ preventScroll: true });
    }
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    onDoubleClick?.(event);
    if (event.defaultPrevented || disabled || disableDoubleClick) {
      return;
    }
    // A double click gives the first panel beside it that has a
    // `defaultSize` that size again.
    const panel = group
      .panelsBeside(id)
      .find((item) => item.props.defaultSize !== undefined);
    if (panel?.props.defaultSize !== undefined) {
      event.preventDefault();
      group.resize(panel.id, panel.props.defaultSize);
      group.report({ isUserInteraction: true });
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> can neither take focus nor hold the grip; a focusable separator is the WAI-ARIA window splitter.
    <div
      aria-label="Resize"
      data-slot="resizable-resize-trigger"
      {...rest}
      aria-controls={controls === undefined ? undefined : String(controls)}
      aria-disabled={disabled || undefined}
      // A separator's orientation is its own, across the group's: the handle
      // between side-by-side panels is a vertical line.
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuemax={max === undefined ? undefined : Number(max)}
      aria-valuemin={min === undefined ? undefined : Number(min)}
      aria-valuenow={now === undefined ? undefined : Number(now)}
      className={cn(
        "relative flex w-px items-center justify-center bg-border ring-offset-background",
        "after:absolute after:inset-s-1/2 after:inset-y-0 after:w-1 after:-translate-x-1/2",
        "focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1",
        "aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full",
        "aria-[orientation=horizontal]:after:inset-s-0 aria-[orientation=horizontal]:after:h-1 aria-[orientation=horizontal]:after:w-full",
        "aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2",
        "[&[aria-orientation=horizontal]>div]:rotate-90",
        className
      )}
      data-separator={separatorState({
        disabled,
        dragging: drag.dragging,
        focused,
        hovered,
      })}
      id={id}
      onBlur={(event) => {
        onBlur?.(event);
        setFocused(false);
      }}
      onDoubleClick={handleDoubleClick}
      onFocus={(event) => {
        onFocus?.(event);
        setFocused(true);
      }}
      onKeyDown={handleKeyDown}
      onMouseDown={(event) => {
        onMouseDown?.(event);
        // A press starts a drag, not focus: the keys come with Tab.
        if (!disabled && event.button === 0) {
          event.preventDefault();
        }
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event);
        drag.end(event);
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        drag.start(event);
      }}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        setHovered(true);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        setHovered(false);
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        drag.move(event);
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event);
        drag.end(event);
      }}
      ref={setElement}
      role="separator"
      style={{
        cursor: disabled && !group.cursorDisabled() ? "not-allowed" : undefined,
        flexBasis: "auto",
        ...style,
        flexGrow: 0,
        flexShrink: 0,
        touchAction: "none",
      }}
      tabIndex={disabled ? undefined : 0}
    >
      {/* The pointer's target: at least 10px across the line for a mouse, 20px for a finger. */}
      <span
        aria-hidden="true"
        style={{
          cursor: showCursor ? cursor : undefined,
          position: "absolute",
          zIndex: 1,
          ...(horizontal
            ? {
                bottom: 0,
                left: "50%",
                top: 0,
                transform: "translateX(-50%)",
                width: `max(100%, ${hitSize}px)`,
              }
            : {
                height: `max(100%, ${hitSize}px)`,
                left: 0,
                right: 0,
                top: "50%",
                transform: "translateY(-50%)",
              }),
        }}
      />
      {withHandle ? (
        <div
          className={cn(
            "bg-border h-6 w-1 rounded-lg z-10",
            "flex h-4 w-3 items-center justify-center",
            "rounded-xs border bg-border"
          )}
          style={{ cursor: showCursor ? cursor : undefined }}
        >
          <GripVerticalIcon aria-hidden="true" className="size-2.5" />
        </div>
      ) : null}
    </div>
  );
};

export const ResizablePanelGroup = Resizable;
export const ResizableHandle = ResizableResizeTrigger;

export type {
  GroupImperativeHandle,
  Layout,
  LayoutChangedMeta,
  PanelImperativeHandle,
  PanelSize,
};
