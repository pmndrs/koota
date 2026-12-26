import type { ReactNode } from 'react';
import { useState } from 'react';
import { type Choice, PickSheet } from '../ui/pick-sheet';
import { Row, RowName, RowValue } from '../ui/row';
import { Switch } from '../ui/switch';
import { ValueInput } from '../ui/value-input';
import styles from './setting.module.css';

interface PickSettingProps<T> extends Choice<T> {
  /** What happens as long as nothing is picked. */
  unset?: string;
}

/** A row with what is picked, which opens a sheet with the options. */
export function PickSetting<T>({ unset, ...choice }: PickSettingProps<T>) {
  const [isPicking, setIsPicking] = useState(false);
  const { label, options, picked } = choice;

  return (
    <>
      <Row onClick={() => setIsPicking(true)}>
        <RowName>{label}</RowName>
        <RowValue>{options.find(({ value }) => value === picked)?.name ?? unset}</RowValue>
      </Row>
      {isPicking && <PickSheet {...choice} onClose={() => setIsPicking(false)} />}
    </>
  );
}

interface PercentSettingProps {
  label: string;
  /** 1 is 100%. */
  value: number;
  min: number;
  max: number;
  onEdit: (value: number) => void;
}

/**
 * A row with a percentage, which a click anywhere on the row edits in place. It can be typed with or
 * without its sign. What is out of range is moved in.
 */
export function PercentSetting({ label, value, min, max, onEdit }: PercentSettingProps) {
  return (
    <Row
      // The input is what the keyboard stops at.
      role={undefined}
      tabIndex={undefined}
      onClick={(e) => e.currentTarget.querySelector('input')!.focus()}
    >
      <RowName>{label}</RowName>
      <span className={styles.input}>
        <ValueInput
          label={label}
          value={`${Math.round(value * 100)}%`}
          onEdit={(text) => {
            const percent = Math.round(Number.parseFloat(text));
            if (!Number.isNaN(percent)) onEdit(Math.min(max, Math.max(min, percent / 100)));
          }}
        />
      </span>
    </Row>
  );
}

interface SwitchSettingProps {
  label: string;
  /** An `Info` that explains it. */
  info?: ReactNode;
  on: boolean;
  onSwitch: (on: boolean) => void;
}

/** A row that turns something on and off. */
export function SwitchSetting({ label, info, on, onSwitch }: SwitchSettingProps) {
  return (
    <Row role="switch" aria-checked={on} aria-label={label} onClick={() => onSwitch(!on)}>
      <RowName>{label}</RowName>
      {info}
      <span className={styles.switch}>
        <Switch on={on} />
      </span>
    </Row>
  );
}
