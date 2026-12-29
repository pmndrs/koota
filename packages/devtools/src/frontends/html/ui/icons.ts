import { chevron } from '../../chevron';
import { cx } from './cx';
import { svg } from './element';
import styles from './icons.module.css';
import { bind, type Live } from './view';

interface IconProps {
  size?: number;
  class?: string;
}

export type Icon = (props?: IconProps) => SVGElement;

type Shape = [tag: 'path' | 'circle', attributes: Record<string, string | number>];

/** An icon is drawn once, and every place that shows it gets a copy. */
function createIcon(...shapes: Shape[]): Icon {
  let drawing: SVGElement | undefined;
  return ({ size = 12, class: name } = {}) => {
    drawing ??= svg(
      'svg',
      { viewBox: '0 0 16 16', fill: 'currentColor' },
      ...shapes.map(([tag, attributes]) => svg(tag, attributes))
    );
    const icon = drawing.cloneNode(true) as SVGElement;
    icon.setAttribute('width', String(size));
    icon.setAttribute('height', String(size));
    if (name) icon.setAttribute('class', name);
    return icon;
  };
}

const line = (width: number) => ({ fill: 'none', stroke: 'currentColor', 'stroke-width': width });

/** The icons of actions are all lines of one weight. */
const drawLines = (d: string, width = 1.3): Shape => [
  'path',
  { d, ...line(width), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
];

export const TraitIcon = createIcon([
  'path',
  {
    d: 'M3 2a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1H3zm0 7a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1H3zm7-7a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1h-3zm0 7a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-3z',
  },
]);

export const EntityIcon = createIcon([
  'path',
  {
    'fill-rule': 'evenodd',
    d: 'M8 2l5.196 3v6L8 14l-5.196-3V5L8 2zm0 2.5l-3.464 2v4l3.464 2 3.464-2v-4l-3.464-2z',
  },
]);

export const WorldIcon = createIcon(
  ['circle', { cx: 8, cy: 8, r: 5.5, ...line(1) }],
  ['path', { d: 'M8 2.5 Q10.5 8 8 13.5 M8 2.5 Q5.5 8 8 13.5 M2.5 8 h11', ...line(1) }]
);

export const ArchetypeIcon = createIcon([
  'path',
  {
    'fill-rule': 'evenodd',
    d: 'M2 2.5h12v11H2v-11zM3 6v2.2h10V6H3zm0 3.2v3.3h10V9.2H3z',
  },
]);

/** Two sets with what is in both filled in, as a query finds the entities that have all of its traits. */
export const QueryIcon = createIcon(
  ['circle', { cx: 5.9, cy: 8, r: 4.4, ...line(1.1) }],
  ['circle', { cx: 10.1, cy: 8, r: 4.4, ...line(1.1) }],
  ['path', { d: 'M8 4.13a4.4 4.4 0 0 1 0 7.74 4.4 4.4 0 0 1 0-7.74z' }]
);

export const GraphIcon = createIcon(
  ['path', { d: 'M8 4L4 12M8 4l4 8', stroke: 'currentColor', 'stroke-width': 1 }],
  ['circle', { cx: 8, cy: 4, r: 2.2 }],
  ['circle', { cx: 4, cy: 12, r: 2.2 }],
  ['circle', { cx: 12, cy: 12, r: 2.2 }]
);

export const SettingsIcon = createIcon(
  [
    'path',
    {
      d: 'M8 4.754a3.246 3.246 0 1 0 0 6.492 3.246 3.246 0 0 0 0-6.492zM5.754 8a2.246 2.246 0 1 1 4.492 0 2.246 2.246 0 0 1-4.492 0z',
    },
  ],
  [
    'path',
    {
      d: 'M9.796 1.343c-.527-1.79-3.065-1.79-3.592 0l-.094.319a.873.873 0 0 1-1.255.52l-.292-.16c-1.64-.892-3.433.902-2.54 2.541l.159.292a.873.873 0 0 1-.52 1.255l-.319.094c-1.79.527-1.79 3.065 0 3.592l.319.094a.873.873 0 0 1 .52 1.255l-.16.292c-.892 1.64.901 3.434 2.541 2.54l.292-.159a.873.873 0 0 1 1.255.52l.094.319c.527 1.79 3.065 1.79 3.592 0l.094-.319a.873.873 0 0 1 1.255-.52l.292.16c1.64.893 3.434-.902 2.54-2.541l-.159-.292a.873.873 0 0 1 .52-1.255l.319-.094c1.79-.527 1.79-3.065 0-3.592l-.319-.094a.873.873 0 0 1-.52-1.255l.16-.292c.893-1.64-.902-3.433-2.541-2.54l-.292.159a.873.873 0 0 1-1.255-.52l-.094-.319zm-2.633.283c.246-.835 1.428-.835 1.674 0l.094.319a1.873 1.873 0 0 0 2.693 1.115l.291-.16c.764-.415 1.6.42 1.184 1.185l-.159.292a1.873 1.873 0 0 0 1.116 2.692l.318.094c.835.246.835 1.428 0 1.674l-.319.094a1.873 1.873 0 0 0-1.115 2.693l.16.291c.415.764-.42 1.6-1.185 1.184l-.291-.159a1.873 1.873 0 0 0-2.693 1.116l-.094.318c-.246.835-1.428.835-1.674 0l-.094-.319a1.873 1.873 0 0 0-2.692-1.115l-.292.16c-.764.415-1.6-.42-1.184-1.185l.159-.291A1.873 1.873 0 0 0 1.945 8.93l-.319-.094c-.835-.246-.835-1.428 0-1.674l.319-.094A1.873 1.873 0 0 0 3.06 4.377l-.16-.292c-.415-.764.42-1.6 1.185-1.184l.292.159a1.873 1.873 0 0 0 2.692-1.115l.094-.319z',
    },
  ]
);

export const MoreIcon = createIcon(
  ['circle', { cx: 3.5, cy: 8, r: 1.3 }],
  ['circle', { cx: 8, cy: 8, r: 1.3 }],
  ['circle', { cx: 12.5, cy: 8, r: 1.3 }]
);

export const InfoIcon = createIcon(
  ['path', { d: 'M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14zm0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16z' }],
  [
    'path',
    {
      d: 'm8.93 6.588-2.29.287-.082.38.45.083c.294.07.352.176.288.469l-.738 3.468c-.194.897.105 1.319.808 1.319.545 0 1.178-.252 1.465-.598l.088-.416c-.2.176-.492.246-.686.246-.275 0-.375-.193-.304-.533L8.93 6.588zM9 4.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0z',
    },
  ]
);

export const AddIcon = createIcon(drawLines('M8 3v10M3 8h10'));
export const ClearIcon = createIcon(drawLines('M4 4l8 8M12 4l-8 8'));
/** For taking away anything, be it an entity or a trait of one. */
export const DestroyIcon = createIcon(
  drawLines('M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.6 8.7h6.8l.6-8.7M6.7 7.2v3.5M9.3 7.2v3.5')
);
/** One thing takes the place of another. */
export const ReplaceIcon = createIcon(
  drawLines('M3 5.5h10M10.5 3L13 5.5 10.5 8M13 10.5H3M5.5 8L3 10.5 5.5 13')
);
export const OpenIcon = createIcon(drawLines('M3 8h10M9 4l4 4-4 4'));
export const BackIcon = createIcon(drawLines('M10 3L5 8l5 5'));
/** The corner that the panel is resized by. */
export const CornerIcon = createIcon(drawLines('M14 4L4 14M14 9.5L9.5 14'));
/** Steps that follow each other, each a little later than the one above it. */
export const SystemIcon = createIcon(drawLines('M2.5 4h6M5 8h7M8.5 12h5'));
export const HotIcon = createIcon([
  'path',
  {
    d: 'M8.600 1C9 3.400 7.700 4.700 6.400 6.200 5.900 5.900 5.600 5.400 5.500 4.700 4.200 6.100 3.500 7.700 3.500 9.700a4.500 4.500 0 0 0 9 0C12.500 6.300 10.600 3.300 8.600 1z',
  },
]);
export const SourceIcon = createIcon(drawLines('M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5'));
export const FilterIcon = createIcon(drawLines('M2.5 3.5h11L9.5 8.4v4.4l-3-1.4v-3z'));
export const CheckIcon = createIcon(drawLines('M3.5 8.5l3 3 6-7'));
/** A delta, as change is written. */
export const ChangeIcon = createIcon(drawLines('M8 3.5L13 12.5H3z'));
export const HideIcon = createIcon(
  drawLines(
    'M1.8 8.2C3.2 5.6 5.4 4 8 4s4.8 1.6 6.2 4.2C12.8 10.8 10.6 12.4 8 12.4S3.2 10.8 1.8 8.2zM3.2 13.8L12.8 2.6'
  )
);
/** An arrow that turns back. */
export const ResetIcon = createIcon(
  drawLines('M5.5 2.8L2.5 5.8l3 3M2.5 5.8h7.2a3.7 3.7 0 0 1 0 7.4H6')
);
export const FitIcon = createIcon(
  drawLines('M2.5 5.8V2.5h3.3M10.2 2.5h3.3v3.3M13.5 10.2v3.3h-3.3M5.8 13.5H2.5v-3.3')
);
export const ListIcon = createIcon(drawLines('M3 4h10M3 8h10M3 12h10'));
export const TreeIcon = createIcon(drawLines('M2.5 3h7M4.5 3v9.5H7M4.5 7.8H7M9.5 7.8h4M9.5 12.5h4'));
/** Entities inside of one circle, which is how the graph draws a group. */
export const GroupIcon = createIcon(
  ['circle', { cx: 8, cy: 8, r: 5.7, ...line(1.3) }],
  ['circle', { cx: 5.9, cy: 8, r: 1.2 }],
  ['circle', { cx: 10.1, cy: 8, r: 1.2 }]
);

const UnfoldLines = createIcon(drawLines(''));

/** Points apart to bring in rows between those on screen, and together to take them out again. */
export function UnfoldIcon(open: Live<boolean>): SVGElement {
  const icon = UnfoldLines();
  bind(open, (isOpen) =>
    icon.firstElementChild!.setAttribute(
      'd',
      isOpen ? 'M5 2.5l3 3 3-3M5 13.5l3-3 3 3' : 'M5 5.5l3-3 3 3M5 10.5l3 3 3-3'
    )
  );
  return icon;
}

const ChevronLines = createIcon(drawLines(chevron.path, chevron.strokeWidth));

interface ChevronProps {
  open: Live<boolean>;
  /** For a row that is inside of a section. */
  nested?: boolean;
  accent?: boolean;
}

/** The arrow of what opens. It points to the side, and turns down once open. */
export function Chevron({ open, nested, accent }: ChevronProps): SVGElement {
  const icon = ChevronLines();
  const name = cx(styles.chevron, {
    [styles.nested]: nested,
    [styles.accent]: accent,
    [styles.open]: open,
  });
  bind(name, (name) => icon.setAttribute('class', name));
  return icon;
}
