import { cx } from './cx';
import styles from './icons.module.css';

interface IconProps {
  size?: number;
  className?: string;
}

function Svg({ size = 12, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" className={className}>
      {children}
    </svg>
  );
}

export function TraitIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 2a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1H3zm0 7a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1H3zm7-7a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1h-3zm0 7a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-3z" />
    </Svg>
  );
}

export function EntityIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path
        fillRule="evenodd"
        d="M8 2l5.196 3v6L8 14l-5.196-3V5L8 2zm0 2.5l-3.464 2v4l3.464 2 3.464-2v-4l-3.464-2z"
      />
    </Svg>
  );
}

export function WorldIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1" />
      <path
        d="M8 2.5 Q10.5 8 8 13.5 M8 2.5 Q5.5 8 8 13.5 M2.5 8 h11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
      />
    </Svg>
  );
}

export function ArchetypeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path fillRule="evenodd" d="M2 2.5h12v11H2v-11zM3 6v2.2h10V6H3zm0 3.2v3.3h10V9.2H3z" />
    </Svg>
  );
}

/** Two sets with what is in both filled in, as a query finds the entities that have all of its traits. */
export function QueryIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="5.9" cy="8" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="10.1" cy="8" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <path d="M8 4.13a4.4 4.4 0 0 1 0 7.74 4.4 4.4 0 0 1 0-7.74z" />
    </Svg>
  );
}

export function GraphIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 4L4 12M8 4l4 8" stroke="currentColor" strokeWidth="1" />
      <circle cx="8" cy="4" r="2.2" />
      <circle cx="4" cy="12" r="2.2" />
      <circle cx="12" cy="12" r="2.2" />
    </Svg>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="3.5" cy="8" r="1.3" />
      <circle cx="8" cy="8" r="1.3" />
      <circle cx="12.5" cy="8" r="1.3" />
    </Svg>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14zm0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16z" />
      <path d="m8.93 6.588-2.29.287-.082.38.45.083c.294.07.352.176.288.469l-.738 3.468c-.194.897.105 1.319.808 1.319.545 0 1.178-.252 1.465-.598l.088-.416c-.2.176-.492.246-.686.246-.275 0-.375-.193-.304-.533L8.93 6.588zM9 4.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0z" />
    </Svg>
  );
}

/** The icons of actions are all lines of one weight. */
function Lines({ d, ...props }: IconProps & { d: string }) {
  return (
    <Svg {...props}>
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function AddIcon(props: IconProps) {
  return <Lines {...props} d="M8 3v10M3 8h10" />;
}

export function ClearIcon(props: IconProps) {
  return <Lines {...props} d="M4 4l8 8M12 4l-8 8" />;
}

/** For taking away anything, be it an entity or a trait of one. */
export function DestroyIcon(props: IconProps) {
  return (
    <Lines
      {...props}
      d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.6 8.7h6.8l.6-8.7M6.7 7.2v3.5M9.3 7.2v3.5"
    />
  );
}

export function OpenIcon(props: IconProps) {
  return <Lines {...props} d="M3 8h10M9 4l4 4-4 4" />;
}

export function BackIcon(props: IconProps) {
  return <Lines {...props} d="M10 3L5 8l5 5" />;
}

/** Steps that follow each other, each a little later than the one above it. */
export function SystemIcon(props: IconProps) {
  return <Lines {...props} d="M2.5 4h6M5 8h7M8.5 12h5" />;
}

export function SourceIcon(props: IconProps) {
  return <Lines {...props} d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" />;
}

export function FilterIcon(props: IconProps) {
  return <Lines {...props} d="M2.5 3.5h11L9.5 8.4v4.4l-3-1.4v-3z" />;
}

/** Two sliders. */
export function OptionsIcon(props: IconProps) {
  return (
    <Lines
      {...props}
      d="M2 5h5.6M11 5h3M2 11h3M8.4 11H14M11 5a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 11 5zM8.4 11A1.7 1.7 0 1 1 5 11a1.7 1.7 0 0 1 3.4 0z"
    />
  );
}

export function CheckIcon(props: IconProps) {
  return <Lines {...props} d="M3.5 8.5l3 3 6-7" />;
}

export function HideIcon(props: IconProps) {
  return (
    <Lines
      {...props}
      d="M1.8 8.2C3.2 5.6 5.4 4 8 4s4.8 1.6 6.2 4.2C12.8 10.8 10.6 12.4 8 12.4S3.2 10.8 1.8 8.2zM3.2 13.8L12.8 2.6"
    />
  );
}

export function FitIcon(props: IconProps) {
  return (
    <Lines {...props} d="M2.5 5.8V2.5h3.3M10.2 2.5h3.3v3.3M13.5 10.2v3.3h-3.3M5.8 13.5H2.5v-3.3" />
  );
}

export function ListIcon(props: IconProps) {
  return <Lines {...props} d="M3 4h10M3 8h10M3 12h10" />;
}

export function TreeIcon(props: IconProps) {
  return <Lines {...props} d="M2.5 3h7M4.5 3v9.5H7M4.5 7.8H7M9.5 7.8h4M9.5 12.5h4" />;
}

/** Entities inside of one circle, which is how the graph draws a group. */
export function GroupIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.7" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="5.9" cy="8" r="1.2" />
      <circle cx="10.1" cy="8" r="1.2" />
    </Svg>
  );
}

/** Points apart to bring in rows between those on screen, and together to take them out again. */
export function UnfoldIcon({ open, ...props }: IconProps & { open: boolean }) {
  return (
    <Lines {...props} d={open ? 'M5 2.5l3 3 3-3M5 13.5l3-3 3 3' : 'M5 5.5l3-3 3 3M5 10.5l3 3 3-3'} />
  );
}

interface ChevronProps {
  open: boolean;
  /** For a row that is inside of a section. */
  nested?: boolean;
  accent?: boolean;
}

/** The arrow of what opens. It points to the side, and turns down once open. */
export function Chevron({ open, nested, accent }: ChevronProps) {
  return (
    <Svg
      className={cx(
        styles.chevron,
        open && styles.open,
        nested && styles.nested,
        accent && styles.accent
      )}
    >
      <path
        d="M6.4 4.9l3.2 3.1-3.2 3.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
